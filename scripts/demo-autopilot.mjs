#!/usr/bin/env node
// demo-autopilot.mjs
//
// Autonomous CDP-driven demo capture for the Atlas Codegeist 2026 video.
//
// Drives the throwaway Chrome (started with --remote-debugging-port=9229)
// through the exact demo sequence that a human would perform, capturing
// a full-resolution PNG screenshot into docs/video/frames/ at each step.
// The frames are later stitched into an mp4 by scripts/demo-stitch.sh
// (requires ffmpeg). This script does NOT record video itself — it is the
// mechanical half of the division of labor: we do the clicking, you do
// the voiceover and the final edit.
//
// Usage:
//   node scripts/demo-autopilot.mjs
//
// Expected state before running:
//   1. A throwaway Chrome is running on 127.0.0.1:9229 and is logged in
//      to https://one-atlas-cdgn.atlassian.net (your session).
//   2. The Atlas issue panel is visible on the TD-3 issue view.
//      (Open https://one-atlas-cdgn.atlassian.net/browse/TD-3 in that
//       Chrome before you run this script — the panel is a jira:issuePanel
//       module and only renders on the issue view.)
//
// What it produces:
//   docs/video/frames/01-board.png        (nav to TD board, settle)
//   docs/video/frames/02-issue-open.png   (open TD-3, panel visible)
//   docs/video/frames/03-triage-running.png
//   docs/video/frames/04-triage-done.png
//   docs/video/frames/05-ship-it-unblocked.png
//   docs/video/frames/06-testplan-running.png
//   docs/video/frames/07-testplan-done.png
//   docs/video/frames/captions.json       (text to burn under each frame)
//   docs/video/README.md                  (post-processing checklist)
//
// Exit codes:
//   0  success (all frames captured, some may be skipped)
//   2  CDP endpoint unreachable
//   3  panel not found on the issue page
//   4  a step failed in a way that means the demo is broken
//
// This script is READ-only with respect to your main Chrome profile. It
// only talks to the CDP endpoint on 9229, which is the throwaway profile.
// It does not touch the keychain, TCC, or your main browser.

import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Use Node's global WebSocket (Node 26 ships it). No deps.
const WS = globalThis.WebSocket;

const CDP_PORT = Number(process.env.CDP_PORT ?? 9229);
const CDP_HOST = "127.0.0.1";
const JIRA_BASE = "https://one-atlas-cdgn.atlassian.net";
const OUTPUT_DIR = "frames"; // relative to docs/video, resolved below

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const docsVideoDir = path.resolve(scriptDir, "../docs/video");
const framesDir = path.join(docsVideoDir, OUTPUT_DIR);

// ---------------------------------------------------------------------------
// tiny CDP client (ws over 127.0.0.1:<port>)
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
// tab discovery
// ---------------------------------------------------------------------------
async function findJiraTab() {
  const res = await fetch(`http://${CDP_HOST}:${CDP_PORT}/json`);
  if (!res.ok) throw new Error("CDP /json returned " + res.status);
  const tabs = (await res.json()).filter((t) => t.type === "page" && t.url?.startsWith(JIRA_BASE));
  return tabs;
}
async function findAnyPageTab() {
  const res = await fetch(`http://${CDP_HOST}:${CDP_PORT}/json`);
  if (!res.ok) throw new Error("CDP /json returned " + res.status);
  const tabs = (await res.json()).filter((t) => t.type === "page");
  return tabs;
}

// ---------------------------------------------------------------------------
// in-page helpers (all run inside the target tab's Runtime.evaluate)
// ---------------------------------------------------------------------------
function jsPanelVisible() {
  // The Atlas issue panel renders buttons with very distinctive labels.
  return !!Array.from(document.querySelectorAll("button")).some((b) => /Triage Issue/.test(b.textContent || ""));
}
function jsRunScriptOnPanel(selectorMatch, action) {
  // Match a button by regex on textContent, then click it.
  const btn = Array.from(document.querySelectorAll("button")).find((b) => selectorMatch.test(b.textContent || ""));
  if (!btn) return { ok: false, reason: "button not found" };
  // Scroll into view then click (Jira panel can be below the fold).
  btn.scrollIntoView({ block: "center" });
  btn.click();
  return { ok: true, label: btn.textContent.trim() };
}

async function cdpEval(cdp, expr, opts = {}) {
  const res = await cdp.send("Runtime.evaluate", {
    expression: expr,
    awaitPromise: opts.awaitPromise !== false,
    returnByValue: true,
    timeout: opts.timeoutMs ?? 30000,
  });
  if (res.exceptionDetails) {
    const err = {
      ok: false,
      reason: "exception",
      detail: res.exceptionDetails.text ?? JSON.stringify(res.exceptionDetails).slice(0, 400),
    };
    return err;
  }
  return { ok: true, value: res.result?.value };
}

async function cdpScreenshot(cdp, outPath) {
  const r = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  if (!r?.data) throw new Error("Page.captureScreenshot returned no data");
  writeFileSync(outPath, Buffer.from(r.data, "base64"));
  return outPath;
}

// ---------------------------------------------------------------------------
// main flow
// ---------------------------------------------------------------------------
async function main() {
  if (!existsSync(docsVideoDir)) mkdirSync(docsVideoDir, { recursive: true });
  mkdirSync(framesDir, { recursive: true });

  console.log("→ locating CDP endpoint http://" + CDP_HOST + ":" + CDP_PORT);
  const jiraTabs = await findJiraTab().catch((e) => { console.error("no CDP:", e.message); process.exit(2); });
  if (jiraTabs.length === 0) {
    console.error("No Jira page open in the throwaway Chrome. Open");
    console.error("  " + JIRA_BASE + "/browse/TD-3 in that Chrome, then re-run.");
    process.exit(3);
  }
  // Pick a tab already on the issue view if possible; else navigate.
  const issueTab = jiraTabs.find((t) => /\/browse\/TD-3/.test(t.url)) ?? jiraTabs[0];
  console.log("→ target tab:", issueTab.url, "(id " + issueTab.id + ")");

  const cdp = new Cdp(issueTab.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");

  const results = [];
  const captions = [];
  const step = async (name, fn) => {
    console.log("\n● " + name);
    try {
      const out = await fn();
      results.push({ step: name, ok: true, note: out?.note });
      if (out?.file) console.log("  saved:", out.file);
      captions.push({ step: name, text: out?.caption ?? name });
      return out;
    } catch (e) {
      results.push({ step: name, ok: false, error: e.message });
      console.error("  FAILED:", e.message);
      throw e; // stop the run — a broken demo is not capturable
    }
  };

  // ── 1: board view ───────────────────────────────────────────────────
  await step("01 board view", async () => {
    await cdp.send("Page.navigate", { url: JIRA_BASE + "/projects/TD/board" });
    await sleep(4000); // let React + Atlassian web-render settle
    const f = path.join(framesDir, "01-board.png");
    await cdpScreenshot(cdp, f);
    return { file: f, caption: "TD board — Epic TD-2, Story TD-3, Bug TD-4, with the 'TD-3 Blocks TD-4' link." };
  });

  // ── 2: open TD-3, panel must be visible ─────────────────────────────
  await step("02 open TD-3 (panel visible)", async () => {
    await cdp.send("Page.navigate", { url: JIRA_BASE + "/browse/TD-3" });
    await sleep(3500);
    // Wait up to 30s for the panel to appear (React + Forge module
    // hydration on a cold session can be slow right after a deploy).
    let found = false;
    for (let i = 0; i < 30 && !found; i++) {
      const r = await cdpEval(cdp, "(" + jsPanelVisible.toString() + ")()");
      found = Boolean(r?.value);
      if (!found) await sleep(1000);
    }
    if (!found) {
      const f = path.join(framesDir, "02-issue-open-NOPANEL.png");
      await cdpScreenshot(cdp, f);
      // Copy the frame so the NUDGE step can reference it.
      throw new Error(
        "Atlas issue panel did not appear on TD-3 within 30s. " +
        "Right after a Fresh deploy the panel can take a cold-boot; " +
        "refresh the tab (Cmd-R) in the throwaway Chrome and re-run. " +
        "A reference frame was saved as 02-issue-open-NOPANEL.png."
      );
    }
    // Give the panel a beat to paint fully, and nudge scroll so the
    // panel is in frame (Jira issue views are tall; the panel is on
    // the right rail and may be below the initial fold).
    await cdpEval(cdp, "window.scrollTo(0, Math.max(0, document.body.scrollHeight * 0.15))");
    await sleep(700);
    const f = path.join(framesDir, "02-issue-open.png");
    await cdpScreenshot(cdp, f);
    return { file: f, caption: "TD-3 (Story: implement CSV export) with the Atlas issue panel — Ship-it gate BLOCKED, three skill buttons." };
  });

  // ── 3: click Triage (boarded, BLOCKED) ─────────────────────────────
  await step("03 click Triage (blocked)", async () => {
    const r = await cdpEval(cdp, "(" + jsRunScriptOnPanel.toString() + ")(/Triage Issue/, 'click')");
    if (!r?.ok || !r?.value?.ok) throw new Error("Triage button not found: " + JSON.stringify(r?.value?.reason));
    await sleep(500);
    const f = path.join(framesDir, "03-triage-running.png");
    await cdpScreenshot(cdp, f);
    return { file: f, caption: "Clicking 'Triage Issue' with the Ship-it gate still BLOCKED. The agent may read, but writes are refused." };
  });

  // ── 4: wait for triage to finish (up to 90s) ────────────────────────
  await step("04 wait for triage result", async () => {
    // The result box appears when state.activeSkill === null AND state.activeResult is set.
    // We poll for a 'Running triage…' → button re-enabled transition.
    const deadline = Date.now() + 90_000;
    let settled = false;
    while (Date.now() < deadline) {
      const r = await cdpEval(cdp, "(() => { const b = Array.from(document.querySelectorAll('button')).find(b => /Triage Issue/.test(b.textContent||'')); return b ? !b.disabled : true; })()");
      if (r?.value === true) { settled = true; break; }
      await sleep(3000);
    }
    if (!settled) throw new Error("Triage was still running after 90s — the agent may have hit its turn limit");
    await sleep(800); // let the result box paint
    const f = path.join(framesDir, "04-triage-done.png");
    await cdpScreenshot(cdp, f);
    return { file: f, caption: "Triage complete. With the gate BLOCKED the agent posted a read-only triage comment; the priority update was correctly refused." };
  });

  // ── 5: click the Ship-it gate to unblock ───────────────────────────
  await step("05 unblock Ship-it gate", async () => {
    const r = await cdpEval(cdp, "(" + jsRunScriptOnPanel.toString() + ")(/Ship-it gate/, 'click')");
    if (!r?.ok || !r?.value?.ok) throw new Error("Ship-it gate button not found");
    await sleep(700);
    const f = path.join(framesDir, "05-ship-it-unblocked.png");
    await cdpScreenshot(cdp, f);
    return { file: f, caption: "Ship-it gate UNBLOCKED. The agent may now write to the issue." };
  });

  // ── 6: click Triage again (this time it can update priority) ───────
  await step("06 re-run Triage (unblocked)", async () => {
    const r = await cdpEval(cdp, "(" + jsRunScriptOnPanel.toString() + ")(/Triage Issue/, 'click')");
    if (!r?.ok || !r?.value?.ok) throw new Error("Triage button re-click failed");
    await sleep(500);
    const f = path.join(framesDir, "06-triage-running-2.png");
    await cdpScreenshot(cdp, f);
    const deadline = Date.now() + 90_000;
    let settled = false;
    while (Date.now() < deadline) {
      const rr = await cdpEval(cdp, "(() => { const b = Array.from(document.querySelectorAll('button')).find(b => /Triage Issue/.test(b.textContent||'')); return b ? !b.disabled : true; })()");
      if (rr?.value === true) { settled = true; break; }
      await sleep(3000);
    }
    if (!settled) throw new Error("Second triage run did not settle in 90s");
    await sleep(800);
    const g = path.join(framesDir, "07-triage-done-2.png");
    await cdpScreenshot(cdp, g);
    return { file: g, caption: "Triage again with the gate unblocked — the agent now updates the priority AND adds the comment." };
  });

  // ── 8: re-block the gate, then Build Test Plan ─────────────────────
  await step("08 re-block + Build Test Plan", async () => {
    const rb = await cdpEval(cdp, "(" + jsRunScriptOnPanel.toString() + ")(/Ship-it gate/, 'click')");
    if (!rb?.ok) throw new Error("re-block failed");
    await sleep(600);
    const rt = await cdpEval(cdp, "(" + jsRunScriptOnPanel.toString() + ")(/Build Test Plan/, 'click')");
    if (!rt?.ok || !rt?.value?.ok) throw new Error("Build Test Plan button not found");
    await sleep(500);
    const f = path.join(framesDir, "08-testplan-running.png");
    await cdpScreenshot(cdp, f);
    const deadline = Date.now() + 120_000;
    let settled = false;
    while (Date.now() < deadline) {
      const rr = await cdpEval(cdp, "(() => { const b = Array.from(document.querySelectorAll('button')).find(b => /Build Test Plan/.test(b.textContent||'')); return b ? !b.disabled : true; })()");
      if (rr?.value === true) { settled = true; break; }
      await sleep(3000);
    }
    if (!settled) throw new Error("Test plan did not settle in 120s");
    await sleep(800);
    const g = path.join(framesDir, "09-testplan-done.png");
    await cdpScreenshot(cdp, g);
    return { file: g, caption: "Build Test Plan (TWG) complete — a structured Given/When/Then plan is appended as a comment, grounded in the epic + linked issues + components." };
  });

  cdp.close();

  // Persist the results + captions.
  writeFileSync(path.join(docsVideoDir, "captions.json"), JSON.stringify({ generatedAt: new Date().toISOString(), steps: results, captions }, null, 2));

  const okCount = results.filter((r) => r.ok).length;
  console.log("\n✓ captured " + okCount + "/" + results.length + " steps into " + framesDir);
}

main().catch((e) => {
  console.error("\n✗ autopilot failed:", e.message);
  process.exit(4);
});