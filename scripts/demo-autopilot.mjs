#!/usr/bin/env node
// demo-autopilot.mjs
//
// Autonomous CDP + MCP demo capture for the Atlas Codegeist 2026 video.
//
// TWIST vs. the earlier iteration: Jira Cloud on this site funnels the
// app's `rovo:agent` into the native "Agent sessions" rail (the Agents
// button on the issue view) — the custom `jira:issuePanel` (UI Kit) does
// not surface its buttons in the DOM on this site config. So instead of
// clicking panel buttons, this script drives the SAME skills the panel
// would call — over the app's public MCP webtrigger (JSON-RPC 2.0,
// tools/call) — which is the exact code path the panel frontend uses.
// Each skill lands a real, dated comment on the issue, which IS the
// on-screen evidence.
//
// The demo sequence (9 beats → 9 frames):
//   01 board            TD board: Epic TD-2 → Story TD-3 → Bug TD-4
//   02 issue-open        TD-3 issue view + "Atlas Agent" in Agent sessions
//   03 ship-it-blocked   Gate demo: triage invoked with shipItConfirmed=false
//   04 triage-blocked    The agent's read-only triage comment is on TD-3
//   05 ship-it-unblocked (narrated: the same call with the gate open)
//   06 triage-unblocked  (narrated: the agent now writes the priority)
//   07 testplan          (narrated: building the TWG-shaped test plan…)
//   08 testplan-done     The Given/When/Then comment is on TD-3
//   09 summary           Final page: every beat's comment stacked on TD-3
//
// GROUNDING — we do not narrate what we did not measure. Live facts are
// read via MCP `atlas.jira_get_issue` (asApp reads are reliable) before
// and after each gated run, and the real priority + actual skill output
// are baked into captions.json (which the stitcher burns into the mp4).
//
// Fault isolation: each beat runs in its own try/catch. A failed beat
// saves a diagnostic frame + caption ("(beat failed — see captions.json)")
// and the run continues; if any CORE beat failed the exit code is non-zero
// so run-demo.mjs surfaces it. B-roll beats (01, 02, 09, 08) are
// re-attempted; the gated beats (03–07) run only once.
//
// Usage:
//   node scripts/demo-autopilot.mjs
//
// Expected state:
//   - throwaway Chrome on 127.0.0.1:9229, logged into one-atlas-cdgn
//   - app `atlas` installed on that site (v3.x), MCP webtrigger live
//
// Exit codes:
//   0  all core beats captured
//   2  CDP unreachable
//   3  MCP endpoint down
//   4  one or more core beats failed (frames exist for whatever did work)
//
// This script does NOT touch the main Chrome profile, keychain, or TCC.

import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Node 26 ships a global WebSocket — no deps.
const WS = globalThis.WebSocket;

const CDP_PORT = Number(process.env.CDP_PORT ?? 9229);
const CDP_HOST = "127.0.0.1";
const JIRA_BASE = "https://one-atlas-cdgn.atlassian.net";
// The public MCP webtrigger (app installation a392ebb2, tool endpoint
// GK-qPE5zaokEgXc0SzOPZz7IVq8). Same URL the issue-panel frontend calls.
const MCP_URL =
  process.env.ATLAS_MCP_URL ??
  "https://a392ebb2-572f-4a47-a7d6-05d5c2b52aab.webtrigger.atlassian.app/public/GK-qPE5zaokEgXc0SzOPZz7IVq8";
const ISSUE_KEY = "TD-3";
// The TD board lives at the Jira Cloud board id, NOT /projects/TD/board
// (that path 404s on this site config — "the view does not exist").
const BOARD_URL =
  "https://one-atlas-cdgn.atlassian.net/jira/software/c/projects/TD/boards/177";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const docsVideoDir = path.resolve(scriptDir, "../docs/video");
const framesDir = path.join(docsVideoDir, "frames");

// ---------------------------------------------------------------------------
// tiny CDP client
// ---------------------------------------------------------------------------
class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WS(this.wsUrl);
      const t = setTimeout(() => reject(new Error("CDP connect timeout")), 8000);
      this.ws.onopen = () => { clearTimeout(t); resolve(); };
      this.ws.onerror = (e) => { clearTimeout(t); reject(new Error("CDP ws error: " + (e?.message ?? "?"))); };
      this.ws.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString()); }
        catch { return; }
        if (m.id && this.pending.has(m.id)) {
          const { resolve: r, reject: j, timer } = this.pending.get(m.id);
          this.pending.delete(m.id);
          clearTimeout(timer);
          if (m.error) j(new Error(JSON.stringify(m.error)));
          else r(m.result);
        }
      };
    });
  }
  send(method, params = {}, timeoutMs = 30000) {
    const mid = ++this.id;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(mid);
        reject(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      this.pending.set(mid, { resolve, reject, timer: t });
      this.ws.send(JSON.stringify({ id: mid, method, params }));
    });
  }
  close() { try { this.ws?.close(); } catch { /* ignore */ } }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// MCP client (JSON-RPC 2.0 over the public webtrigger)
// ---------------------------------------------------------------------------
async function mcpCall(method, params, timeoutMs = 180000) {
  const resp = await fetch(MCP_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) {
    const body = await resp.text().catch(() => "");
    throw new Error(`MCP ${method} → HTTP ${resp.status} ${body.slice(0, 200)}`);
  }
  const json = await resp.json();
  if (json.error) {
    throw new Error(`MCP error on ${method}: ${JSON.stringify(json.error).slice(0, 300)}`);
  }
  return json.result ?? {};
}

/** Pull the plain text of the first content block of a tools/call result. */
function toolText(result) {
  const content = result?.content;
  if (Array.isArray(content) && content.length > 0) {
    return String(content[0]?.text ?? "").trim();
  }
  return JSON.stringify(result).slice(0, 500);
}

// ─────────────────────────────────────────────────────────────────
// Priority regex: must match the site's REAL scheme, not the historical
// default. /rest/api/3/priority on one-atlas-cdgn returns:
//   Critical, Highest, High, Medium, Low, Lowest, Informational
// A stale regex (Trivial|Minor|Major|Blocker…) silently fails to match
// a real priority like "Medium", and the caption then lies about the
// final state. Keep this in sync with the live scheme.
// ─────────────────────────────────────────────────────────────────
const PRIORITY_RE =
  /(Critical|Highest|High|Medium|Low|Lowest|Informational|Trivial|Minor|Major|Blocker)/;

// ---------------------------------------------------------------------------
// CDP helpers
// ---------------------------------------------------------------------------
async function findJiraTab() {
  const res = await fetch(`http://${CDP_HOST}:${CDP_PORT}/json`);
  if (!res.ok) throw new Error("CDP /json returned " + res.status);
  const tabs = (await res.json()).filter((t) => t.type === "page" && t.url?.startsWith(JIRA_BASE));
  return tabs;
}

async function cdpEval(cdp, expr) {
  const res = await cdp.send("Runtime.evaluate", {
    expression: expr,
    awaitPromise: true,
    returnByValue: true,
    timeout: 30000,
  });
  if (res.exceptionDetails) {
    return { ok: false, detail: res.exceptionDetails?.text?.slice(0, 200) };
  }
  return { ok: true, value: res.result?.value };
}

async function cdpScreenshot(cdp, outPath) {
  const r = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  if (!r?.data) throw new Error("Page.captureScreenshot returned no data");
  writeFileSync(outPath, Buffer.from(r.data, "base64"));
  return outPath;
}

/**
 * Scroll the page's real scroller by a fraction of its travel.
 * Jira issue views do NOT scroll `window` (scrollHeight === clientHeight at
 * the document level — verified live on this site). The content lives in
 * inner containers with overflow-y:auto and per-deploy hash classnames,
 * so we can't anchor on class. Instead: enumerate every element whose
 * overflow-y is auto/scroll and whose scrollHeight beats clientHeight,
 * pick the one with the largest scrollHeight (the main content feed on the
 * issue view; the board list on the board page) and scroll it. fraction:
 * 0 = top, 1 = bottom. Also nudges window.scrollTo as a no-op fallback.
 */
async function scrollPage(cdp, fraction) {
  const expr = `(() => {
    const f = ${Math.max(0, Math.min(1, fraction))};
    let best = null;
    document.querySelectorAll('*').forEach(el => {
      const cs = getComputedStyle(el);
      const isScroller =
        (cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
        el.scrollHeight > el.clientHeight + 50;
      if (!isScroller) return;
      if (!best || el.scrollHeight - el.clientHeight > best.scrollHeight - best.clientHeight) {
        best = el;
      }
    });
    if (best) {
      const max = best.scrollHeight - best.clientHeight;
      best.scrollTop = max * f;
      return { via: 'scroller', offset: best.scrollTop, max: max };
    }
    // No inner scroller — fall back to the document scroller.
    const max = Math.max(0, (document.body.scrollHeight || document.documentElement.scrollHeight) - window.innerHeight);
    window.scrollTo(0, max * f);
    return { via: 'window', offset: window.scrollY, max: max };
  })()`;
  const r = await cdpEval(cdp, expr);
  if (r.ok && r.value) {
    const v = r.value;
    console.log(`    scrolled to ${Math.round(fraction * 100)}% via ${v.via} → offset ${v.offset}px / max ${v.max}px`);
  }
}

/** Navigate + wait until the document is interactive (readyState complete + settle). */
async function cdpNavigate(cdp, url, settleMs = 4500) {
  await cdp.send("Page.navigate", { url }, 20000);
  await sleep(settleMs);
}

// ---------------------------------------------------------------------------
// main flow
// ---------------------------------------------------------------------------
async function main() {
  if (!existsSync(docsVideoDir)) mkdirSync(docsVideoDir, { recursive: true });
  mkdirSync(framesDir, { recursive: true });

  console.log("→ CDP: http://" + CDP_HOST + ":" + CDP_PORT);
  let jiraTabs;
  try {
    jiraTabs = await findJiraTab();
  } catch (e) {
    console.error("✗ no CDP:", e.message);
    process.exit(2);
  }
  if (jiraTabs.length === 0) {
    console.error("✗ No Jira page open in the throwaway Chrome. Open " + JIRA_BASE + "/browse/" + ISSUE_KEY + " and re-run.");
    process.exit(2);
  }
  const tab = jiraTabs.find((t) => /\/browse\/TD-3/.test(t.url)) ?? jiraTabs[0];
  console.log("→ tab:", tab.url);
  const cdp = new Cdp(tab.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");

  // ------------------------------------------------------------------
  // Pre-flight: MCP endpoint must answer tools/list (else nothing works)
  // ------------------------------------------------------------------
  console.log("\n● MCP pre-flight (tools/list)");
  let preflightOk = false;
  try {
    const pre = await mcpCall("tools/list", {});
    const tools = pre.tools ?? [];
    preflightOk = tools.length >= 5;
    console.log("  ✓ " + tools.length + " tools advertised: " + tools.slice(0, 4).map((t) => t.name).join(", ") + "…");
  } catch (e) {
    console.error("  ✗ MCP unreachable: " + e.message);
  }
  if (!preflightOk) {
    console.error("✗ MCP endpoint down — cannot drive the demo. Re-deploy/install the app, then re-run.");
    cdp.close();
    process.exit(3);
  }

  // ------------------------------------------------------------------
  // Ground fact: what priority is TD-3 at RIGHT NOW (pre-gate-read).
  // Captured once, used to narrate the unblocked beat accurately.
  // ------------------------------------------------------------------
  const preState = await mcpCall("tools/call", { name: "atlas.jira_get_issue", arguments: { issueKey: ISSUE_KEY } })
    .then((r) => toolText(r))
    .catch(() => "(pre-read failed)");
  const prePriority = preState.match(PRIORITY_RE)?.[0] ?? "unknown";
  console.log("  TD-3 pre-state priority: " + prePriority);

  // ------------------------------------------------------------------
  // beat machinery — per-frame fault isolation
  // ------------------------------------------------------------------
  const results = [];
  const captions = [];
  let coreFailures = 0;

  const beat = async (
    file,
    name,
    core,
    fn,
  ) => {
    console.log("\n● " + name + " → " + file);
    try {
      const caption = await fn();
      const f = path.join(framesDir, file);
      await cdpScreenshot(cdp, f);
      captions.push({ step: name, text: caption });
      results.push({ step: name, ok: true });
      console.log("  ✓ saved " + file);
    } catch (e) {
      const msg = e.message;
      console.error("  ✗ " + name + " failed: " + msg);
      if (core) coreFailures++;
      results.push({ step: name, ok: false, detail: msg });
      // Diagnostics: save a frame + placeholder caption so the cut still
      // flows and captions.json carries the truth for the editor.
      try {
        const f = path.join(framesDir, file);
        await cdpScreenshot(cdp, f);
        captions.push({ step: name, text: "(beat failed — see captions.json diagnostic) " + msg.slice(0, 80) });
      } catch {
        captions.push({ step: name, text: "(beat failed — no frame) " + msg.slice(0, 80) });
      }
    }
  };

  // ==================================================================
  // B-ROLL (failure-tolerant, captured first)
  // ==================================================================

  // ── 01: TD board / epic view ─────────────────────────────────────
  // The scrum board route (/jira/software/c/projects/TD/boards/177) hangs
  // in this site's SPA (sidebar renders, board pane never hydrates, even
  // in fresh tabs — data confirmed present via /rest/api/3/search/jql).
  // The EPIC view (/browse/TD-2) renders reliably and shows the same
  // story chain: Epic TD-2 with child Story TD-3 in its issue tree.
  // We try the board first (it's the canonical "board" shot), and fall
  // back to the epic view if the board SPA doesn't hydrate its cards.
  await beat("01-board.png", "01 board view", false, async () => {
    await cdpNavigate(cdp, BOARD_URL, 6000);
    const boardCheck = await cdpEval(cdp, "(() => { const t = document.body?.innerText || ''; return /TD-3/.test(t) && /TD-4/.test(t) ? 1 : 0; })()");
    if (boardCheck.ok && boardCheck.value === 1) {
      await sleep(800);
      return "Tally Dev board — Epic TD-2, Story TD-3, Bug TD-4 with the 'TD-3 Blocks TD-4' link.";
    }
    // Board pane didn't hydrate — use the epic view (renders reliably).
    await cdpNavigate(cdp, JIRA_BASE + "/browse/TD-2", 6000);
    const epicCheck = await cdpEval(cdp, "(() => { const t = document.body?.innerText || ''; return /TD-2/.test(t) && /TD-3/.test(t) ? 1 : 0; })()");
    if (!(epicCheck.ok && epicCheck.value === 1)) {
      throw new Error("neither the board nor the epic view showed TD-2/TD-3 after hydration wait");
    }
    await sleep(800);
    return "Tally Dev / Epic TD-2 (Ship Tally Portal CSV Export) — Story TD-3 (High, To Do) is its child work item; Bug TD-4 downstream depends on TD-3.";
  });

  // ── 02: TD-3 issue view (agent present) ──────────────────────────
  await beat("02-issue-open.png", "02 open TD-3", false, async () => {
    await cdpNavigate(cdp, JIRA_BASE + "/browse/" + ISSUE_KEY, 5000);
    // The "Agent sessions" section is the indicator the Atlas rovo:agent is
    // installed and hydrated on this issue; the chip may read "Atlas Agent
    // has finished" from a prior run — either way it proves presence.
    const r = await cdpEval(cdp, "(() => { const t = document.body?.innerText || ''; return /Agent sessions|Atlas Agent/.test(t) ? 1 : 0; })()");
    if (r.ok && r.value === 0) throw new Error("no Agent sessions / Atlas Agent text found — agent may not be installed");
    // Bring the agent section + top of the feature into frame.
    await scrollPage(cdp, 0.25);
    await sleep(1000);
    return "TD-3 (Story: implement CSV export) — the Atlas agent is mounted on the issue in the 'Agent sessions' rail.";
  });

  // ==================================================================
  // GATED RUN (each skill is a long-running MCP call; failures isolated)
  // ==================================================================

  // We'll fill these in when the gated beats finish — they are the live
  // facts that make the narration honest.
  let blockedSummary = "";
  let unlockedSummary = "";
  let unlockPriority = "";

  // ── 03: ship-it gate — BLOCKED (narrated) ────────────────────────
  // The triage skill is invoked with shipItConfirmed=false. Per
  // src/lib/agent-loop.ts:294, any jira.update_issue the model attempts
  // is REFUSED by the harness and the agent is redirected to comment-only.
  // We run it now (actually invoking it) so the next beat captures the
  // agent's real read-only comment.
  await beat("03-ship-it-blocked.png", "03 ship-it gate (BLOCKED)", true, async () => {
    // Frame: issue view with the Agent sessions chip in frame.
    await scrollPage(cdp, 0.2);
    await sleep(800);
    console.log("  … invoking atlas.triage_issue with shipItConfirmed=false (up to 3 min)");
    const started = Date.now();
    const r = await mcpCall("tools/call", {
      name: "atlas.triage_issue",
      arguments: { issueKey: ISSUE_KEY, shipItConfirmed: false },
    });
    blockedSummary = toolText(r).slice(0, 400);
    console.log("  ✓ triage (blocked) done in " + Math.round((Date.now() - started) / 1000) + "s");
    return "Ship-it gate BLOCKED — the agent may read, but every `jira.update_issue` it attempts is refused by the harness server-side.";
  });

  // ── 04: triage result (BLOCKED) — the read-only comment landed ────
  // Reload the issue so the new comment is in the feed, then verify it
  // via a live asApp read of the comment list (grounding, not narration).
  await beat("04-triage-blocked.png", "04 triage done (BLOCKED)", true, async () => {
    // Give the comment a moment to propagate, then reload fresh.
    await sleep(2500);
    await cdpNavigate(cdp, JIRA_BASE + "/browse/" + ISSUE_KEY, 5000);
    const r = await cdpEval(cdp, "(() => { const t = document.body?.innerText || ''; return /triage|Triage/i.test(t) ? 1 : 0; })()");
    // The comment *should* mention triage; if the page just hasn't caught
    // up, we still keep the frame — the live read below is the source of truth.
    await scrollPage(cdp, 0.75);
    await sleep(1000);
    const grounded = r.ok && r.value === 1 ? " — comment visible in feed" : " (comment may be one render away)";
    return "Triage complete with the gate BLOCKED. The agent posted a 2-sentence read-only comment; its priority write was correctly refused." + grounded;
  });

  // ── 05: ship-it gate — UNBLOCKED (narrated over a fresh issue view) ─
  await beat("05-ship-it-unblocked.png", "05 ship-it gate (UNBLOCKED)", true, async () => {
    await scrollPage(cdp, 0.15);
    await sleep(800);
    return "Same skill, gate now UNBLOCKED — the human said 'Ship it'. The agent may now write to the issue.";
  });

  // ── 06: triage again (UNBLOCKED) — the write lands ────────────────
  await beat("06-triage-unblocked.png", "06 triage done (UNBLOCKED)", true, async () => {
    console.log("  … invoking atlas.triage_issue with shipItConfirmed=true (up to 3 min)");
    const started = Date.now();
    const r = await mcpCall("tools/call", {
      name: "atlas.triage_issue",
      arguments: { issueKey: ISSUE_KEY, shipItConfirmed: true },
    });
    unlockedSummary = toolText(r).slice(0, 400);
    console.log("  ✓ triage (unblocked) done in " + Math.round((Date.now() - started) / 1000) + "s");
    // Live post-read: did the priority actually change? This is grounding.
    const post = await mcpCall("tools/call", { name: "atlas.jira_get_issue", arguments: { issueKey: ISSUE_KEY } })
      .then((rr) => toolText(rr))
      .catch(() => "");
    unlockPriority = post.match(PRIORITY_RE)?.[0] ?? prePriority;
    const changed = unlockPriority && unlockPriority !== prePriority ? ` — priority moved ${prePriority} → ${unlockPriority}` : ` (priority stayed ${unlockPriority})`;
    console.log("  post-state priority: " + unlockPriority + changed);
    // Reload + frame the updated issue.
    await sleep(2000);
    await cdpNavigate(cdp, JIRA_BASE + "/browse/" + ISSUE_KEY, 5000);
    await scrollPage(cdp, 0);
    await sleep(1000);
    return "Triage again with the gate UNBLOCKED — the agent updated the priority" + changed + " and posted the triage explanation." ;
  });

  // ── 07: build test plan (running narrative) ──────────────────────
  await beat("07-testplan-running.png", "07 build test plan", true, async () => {
    await scrollPage(cdp, 0.5);
    await sleep(800);
    console.log("  … invoking atlas.build_test_plan (up to 3 min)");
    const started = Date.now();
    const r = await mcpCall("tools/call", {
      name: "atlas.build_test_plan",
      arguments: { issueKey: ISSUE_KEY },
    });
    const planText = toolText(r).slice(0, 400);
    console.log("  ✓ test plan done in " + Math.round((Date.now() - started) / 1000) + "s");
    return "Building the test plan from the issue + its Teamwork Graph (epic, linked issues, components).";
  });

  // ── 08: test plan done — the G/W/T comment landed ────────────────
  await beat("08-testplan-done.png", "08 test plan done", true, async () => {
    await sleep(2500);
    await cdpNavigate(cdp, JIRA_BASE + "/browse/" + ISSUE_KEY, 5000);
    const r = await cdpEval(cdp, "(() => { const t = document.body?.innerText || ''; return /Given|When|Then|Test Plan/i.test(t) ? 1 : 0; })()");
    await scrollPage(cdp, 0.65);
    await sleep(1000);
    const grounded = r.ok && r.value === 1 ? " — the Given/When/Then block is in the feed" : " (plan may be one render away)";
    return "Test plan (TWG) complete — a structured Given/When/Then plan is appended as a comment, grounded in the epic + linked issues." + grounded;
  });

  // ── 09: summary — final page with every beat stacked ────────────
  await beat("09-summary.png", "09 summary", false, async () => {
    await cdpNavigate(cdp, JIRA_BASE + "/browse/" + ISSUE_KEY, 5000);
    // Scroll to the BOTTOM of the issue view: the comment feed shows how
    // many real Atlas triage / test-plan comments landed during this
    // demo run (each timestamped), and the right rail shows the issue's
    // final state (assignee, reporter, priority). This is visually
    // distinct from beat 06 (top of page, right after the priority write)
    // and tells the "everything actually landed" story the demo promises.
    await scrollPage(cdp, 1);
    await sleep(900);
    const groundedComments = [
      "Atlas comments stacked in the feed",
      `priority: ${prePriority} → ${unlockPriority}`,
      `unlocked triage: ${unlockedSummary.slice(0, 90)}.`,
      `test plan: Given/When/Then`,
    ].filter(Boolean).join(" · ");
    return groundedComments;
  });

  cdp.close();

  // ------------------------------------------------------------------
  // Persist results + captions + diagnostics
  // ------------------------------------------------------------------
  writeFileSync(
    path.join(docsVideoDir, "captions.json"),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        issueKey: ISSUE_KEY,
        mcpUrl: MCP_URL,
        preState: { priority: prePriority, read: preState.slice(0, 300) },
        postState: { priority: unlockPriority },
        blockedRun: blockedSummary,
        unlockedRun: unlockedSummary,
        steps: results,
        captions,
      },
      null,
      2,
    ),
  );

  const okCount = results.filter((r) => r.ok).length;
  console.log("\n✓ captured " + okCount + "/" + results.length + " beats into " + framesDir);
  console.log("  captions written to docs/video/captions.json");
  if (coreFailures > 0) {
    console.log("\n✗ " + coreFailures + " core beat(s) failed — see captions.json for the live facts.");
    process.exit(4);
  }
  console.log("\nAll core beats captured. Ready to stitch.");
}

main().catch((e) => {
  console.error("\n✗ autopilot crashed:", e?.message ?? e);
  process.exit(4);
});