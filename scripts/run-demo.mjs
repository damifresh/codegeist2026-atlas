#!/usr/bin/env node
// run-demo.sh-equivalent: the single terminal entry point that drives
// steps 1-4 of the Dec 15 checklist autonomously and leaves you with a
// finished, watchable mp4. You (the human) do steps 5-6: optional
// voiceover, YouTube upload, DevPost submit.
//
// Usage:
//   node scripts/run-demo.mjs
//
// Steps (all autonomous, no human clicks required):
//   1. Ensure throwaway Chrome is up on 127.0.0.1:9229 (launch if not).
//   2. Reload the Jira tab via CDP Page.reload (TCC-free — no osascript /
//      no System Events / no keychain). Wait for the Atlas panel to render.
//   3. Run the autopilot (node scripts/demo-autopilot.mjs) — captures the
//      9 framed beats + captions.json.
//   4. Stitch: bash scripts/demo-stitch.sh -> docs/video/atlas-demo-raw.mp4.
//   5. Print the handoff: the mp4 path + your steps 5-6.
//
// This does NOT touch your main Chrome, keychain, or TCC. It only talks to
// the throwaway profile's CDP endpoint and spawns node/bash children.
//
// Exit codes:
//   0  mp4 produced successfully
//   1  CDP unreachable after launch attempt
//   2  autopilot failed (panel never rendered / a step threw)
//   3  stitch failed (no frames / ffmpeg problem)

import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";

const scriptPath = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(scriptPath), "..");
const CDP_PORT = Number(process.env.CDP_PORT ?? 9229);
const CDP_HOST = "127.0.0.1";
const THROWAWAY_DIR =
  process.env.CHROME_THROWAWAY_DIR ??
  "/private/var/folders/13/hptm7dt95psgf3y_8ktd8d980000gn/T/opencode/chrome_cdp_throwaway";
const JIRA_BASE = "https://one-atlas-cdgn.atlassian.net";

const log = (m) => console.log("  " + m);
const step = (n, m) => console.log(`\n[${n}/5] ${m}`);
const fail = (code, msg) => {
  console.error("\n✗ " + msg);
  process.exit(code);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// step 1: ensure CDP endpoint is alive (launch throwaway Chrome if needed)
// ---------------------------------------------------------------------------
function cdpAlive() {
  return new Promise((resolve) => {
    const req = http.get(
      `http://${CDP_HOST}:${CDP_PORT}/json/version`,
      (res) => {
        let d = "";
        res.on("data", (c) => (d += c));
        res.on("end", () => resolve(res.statusCode === 200));
      }
    );
    req.on("error", () => resolve(false));
    req.setTimeout(4000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureChrome() {
  step(1, "ensuring throwaway Chrome is up on " + CDP_HOST + ":" + CDP_PORT);
  if (await cdpAlive()) {
    log("CDP already alive — reusing the existing throwaway Chrome.");
    return;
  }
  log("CDP not alive. Launching throwaway Chrome (headless-capable, TCC-free).");
  const chromeBin = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!existsSync(chromeBin)) fail(1, "Google Chrome not found at " + chromeBin);
  mkdirSync(THROWAWAY_DIR, { recursive: true });
  const args = [
    "--user-data-dir=" + THROWAWAY_DIR,
    "--remote-debugging-port=" + CDP_PORT,
    "--no-first-run",
    "--no-default-browser-check",
    JIRA_BASE + "/browse/TD-3",
  ];
  const child = spawn(chromeBin, args, { detached: true, stdio: "ignore" });
  child.unref();
  // Give Chrome a few seconds to bind the CDP port.
  for (let i = 0; i < 15; i++) {
    await sleep(1000);
    if (await cdpAlive()) {
      log("Chrome is up and CDP is live.");
      return;
    }
  }
  fail(
    1,
    "Chrome launched but CDP is not responding after 15s. " +
      "If a TCC/Screen-Recording prompt appeared, allow it, or run Chrome once by hand: " +
      chromeBin + " " + args.join(" ")
  );
}

// ---------------------------------------------------------------------------
// step 2: reload the Jira tab via CDP + wait for the Atlas panel
// ---------------------------------------------------------------------------
async function reloadAndWaitForPanel() {
  step(2, "pointing the Jira tab at TD-3 via CDP and waiting for the Atlas panel");
  const WS = globalThis.WebSocket;
  const tabs = (await (await fetch(`http://${CDP_HOST}:${CDP_PORT}/json`)).json())
    .filter((t) => t.type === "page" && t.url?.startsWith(JIRA_BASE));
  if (tabs.length === 0) {
    fail(2, "No Jira tab in the throwaway Chrome. Open " + JIRA_BASE + "/browse/TD-3 in it, then re-run.");
  }
  const tab = tabs.find((t) => /\/browse\/TD-3/.test(t.url)) ?? tabs[0];
  log("target tab: " + tab.url);

  const ws = new WS(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("ws connect timeout")), 8000);
    ws.onopen = () => {
      clearTimeout(t);
      res();
    };
    ws.onerror = (e) => {
      clearTimeout(t);
      rej(new Error("ws error: " + (e?.message ?? "?")));
    };
  });

  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    let m;
    try {
      m = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString());
    } catch {
      return;
    }
    if (m.id && pending.has(m.id)) {
      const { resolve: r, reject: j, timer } = pending.get(m.id);
      pending.delete(m.id);
      clearTimeout(timer);
      m.error ? j(new Error(JSON.stringify(m.error))) : r(m.result);
    }
  };
  const send = (method, params = {}, timeoutMs = 30000) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      const t = setTimeout(() => {
        pending.delete(mid);
        reject(new Error("CDP timeout on " + method));
      }, timeoutMs);
      pending.set(mid, { resolve, reject, timer: t });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });

  // TCC-free reload: Page.reload on the tab (not osascript / not System Events).
  // Navigate to the issue URL explicitly rather than bare-reloading whatever
  // the tab happens to be on: a previous run or an ad-hoc probe may have left
  // it on a non-issue route (e.g. the board), where the Atlas Agent rail does
  // not render and the 45s hydration wait would false-fail.
  await send("Page.enable");
  await send("Page.navigate", { url: JIRA_BASE + "/browse/TD-3" }, 20000);
  log("Navigated to the TD-3 issue view — waiting up to 45s for the Atlas panel to hydrate.");

  // Jira Cloud renders the Atlas agent in the "Agent sessions" rail (the
  // `rovo:agent` module). The `jira:issuePanel` (UI Kit) may be suppressed
  // when the Agent Rail is active, so we detect the rail instead.
  const PANEL_RE = /Agent sessions|Atlas Agent/;
  const deadline = Date.now() + 45_000;
  let rendered = false;
  while (Date.now() < deadline) {
    try {
      const r = await send("Runtime.evaluate", {
        expression:
          "(() => { const t = document.body?.innerText || ''; return /Agent sessions|Atlas Agent/.test(t) ? 1 : 0; })()",
        returnByValue: true,
      });
      if (r?.result?.value === 1) {
        rendered = true;
        break;
      }
    } catch {
      /* tab mid-navigation; retry */
    }
    await sleep(2000);
  }
  ws.close();
  if (!rendered) {
    fail(
      2,
      "The Atlas Agent Rail did not appear after the reload (45s). The app may not be " +
        "installed, or the session expired. Re-login in the throwaway Chrome " +
        "(go to " + JIRA_BASE + " and sign in), then re-run."
    );
  }
  log("Atlas Agent Rail is rendered. ✓");
}

// ---------------------------------------------------------------------------
// step 3: run the autopilot (captures the 9 framed beats + captions.json)
// ---------------------------------------------------------------------------
function runAutopilot() {
  step(3, "running the autopilot (node scripts/demo-autopilot.mjs)");
  try {
    execFileSync("node", ["scripts/demo-autopilot.mjs"], { cwd: root, stdio: "inherit" });
  } catch (e) {
    fail(2, "autopilot exited non-zero: " + (e.message ?? e));
  }
  if (!existsSync(path.join(root, "docs/video/captions.json"))) {
    fail(2, "autopilot finished but produced no captions.json — check the frames dir.");
  }
  log("autopilot complete — frames + captions.json written.");
}

// ---------------------------------------------------------------------------
// step 4: stitch into the final mp4
// ---------------------------------------------------------------------------
function runStitch() {
  step(4, "stitching frames into docs/video/atlas-demo-raw.mp4 (captions burned in)");
  try {
    execFileSync("bash", ["scripts/demo-stitch.sh"], { cwd: root, stdio: "inherit" });
  } catch (e) {
    fail(3, "stitch exited non-zero: " + (e.message ?? e));
  }
  const out = path.join(root, "docs/video/atlas-demo-raw.mp4");
  if (!existsSync(out)) fail(3, "stitch finished but no mp4 at " + out);
  log("mp4 written: " + out);
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
(async () => {
  console.log("Atlas Codegeist 2026 — autonomous demo capture (steps 1-4)");
  console.log("Target site: " + JIRA_BASE);
  console.log("You will do 5-6: optional voiceover + YouTube + DevPost.\n");
  await ensureChrome();
  await reloadAndWaitForPanel();
  runAutopilot();
  runStitch();

  console.log("\n================  HANDOFF  ================");
  console.log("The agent completed steps 1-4. The finished, watchable cut is:");
  console.log("  docs/video/atlas-demo-raw.mp4");
  console.log("");
  console.log("Your steps (5-6):");
  console.log("  5. (Optional) Open the mp4, add voiceover, trim to <5 min, re-export.");
  console.log("     The captions are already burned in — it's watchable as-is.");
  console.log("  6. Upload to YouTube (unlisted is fine) and paste the URL into DevPost.");
  console.log("     Hard deadline: Dec 22, 2026 12:00 PM PST. (Plan: Dec 19.)");
  console.log("=================================================");
  console.log("");
  console.log("Frame stills are in docs/video/frames/ for your editor / teleprompter.");
  console.log("Narration beats are in docs/video/captions.json (one per frame).");
})();