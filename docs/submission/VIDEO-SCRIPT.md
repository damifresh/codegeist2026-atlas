# Atlas — Demo Video Script (4:30)

**Target length:** 4:30 (hard limit 5:00 — DevPost rejects over-length videos)
**Pacing:** ~140 words per minute → ~600 words total
**Recorded by:** human (screen capture + voiceover). Main session drives the screen and supplies URLs.
**Upload:** public YouTube by **Dec 15** (Day 10). Paste URL into `DEVPOST.md`.

## Pre-flight (must be true before hitting Record)

- [ ] `forge tunnel` is running (app v3.8.0 hot-reloaded, deployed) — confirm in terminal
- [ ] Browser tab A: Jira board for **ATLS** at `https://one-atlas-cdgn.atlassian.net` — board shows Epic, API Standard ticket, Bug (created by `scripts/bootstrap-demo.mjs`)
- [ ] Browser tab B: the **Bug** ticket (the one with the red "is blocked by" link to the API ticket) — Atlas panel visible on the right, gate reads `🔒 Ship-it gate: BLOCKED`
- [ ] Terminal tab: repo root, `JIRA_BEARER_TOKEN` exported (only needed if re-running bootstrap)
- [ ] Optional tab C: `curl -s -X POST <MCP_URL> -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'` ready — shows the 9 `atlas.*` tools
- [ ] Mic checked; one take is fine, we edit

## Recording rule

If a segment runs over budget, **cut the next segment, never extend this one.** The 5:00 limit is hard.

---

## Segment 1 — Hook — [0:00 → 0:15]  (~20 words)

**On screen:** Tab B. The Bug ticket, closed up on the red **"is blocked by"** link line. Atlas panel visible on the right, gate showing `🔒 Ship-it gate: BLOCKED`. Mouse hovers, does not click.

**Voiceover:**
> "This bug is blocked by a ticket that isn't done yet. Ask a Jira agent to triage it, and most will just change the priority anyway. Atlas won't — and it's on purpose."

**Cuts:** single shot, 15s. End with the gate button in frame.

---

## Segment 2 — The problem — [0:15 → 0:45]  (~70 words)

**On screen:** Jira site, switch to the ATLS board (Tab A). Pan across: Epic → API Standard ticket → Bug with the blocked-by link. No agent UI yet.

**Voiceover:**
> "Here's the project Atlas triages: one Epic, one API ticket, and this Bug — a Safari 15 login crash — which is blocked by that API ticket. Agents are getting into Jira, but they have two failure modes: they write things a team never approved, and they run on a locked-in LLM the org can't swap. Atlas fixes both: a hard gate on every write, and your own model, your own budget."

**Cuts:** board pan 10s → zoom into the bug's link line 10s → cut to Atlas panel header 5s.

---

## Segment 3 — Product walkthrough — [0:45 → 2:00]  (~160 words)

**On screen:** Tab B (Bug ticket). Atlas issue panel in the right-hand rail. Walk, in order:

1. **0:45** Panel header: "Atlas Agent" + issue key, summary, `Status: To Do · Priority: Medium`, epic name, labels.
2. **0:55** Point at `⚙️ Setup Demo Data` — one line of its subtitle. (Data already exists; do NOT click it on camera — or click it and let it print "Epic exists / tickets already created" — idempotent, looks good.)
3. **1:00** The gate button: `🔒 Ship-it gate: BLOCKED`, subtitle "Agent can only read."
4. **1:10** Click **`◎ Triage Issue`**. Button reads "Running triage…". Wait for the result text to appear (the two-sentence triage note, `❌`-prefixed summary mentioning the blocked write). ~10s of real LLM latency is a feature — leave it.
5. **1:30** Click the gate: it flips to `✅ Ship-it gate: UNBLOCKED` (subtitle "Agent may write to this issue").
6. **1:40** Click **`◎ Triage Issue`** again. This time the result is `✅`-prefixed.
7. **1:50** Flip left to the Jira issue itself: the **priority chip has changed** (e.g. Medium → High/Blocker — whatever the agent chose; the point is the chip moved). The triage comment is in the issue's comment list.

**Voiceover:**
> "This is the Atlas panel — it lives on the issue, right there. It's showing me the bug's summary, status, priority, its Epic, and its labels. And this: a `Set-up demo data` button that builds the whole project in one click, and the `Ship-it gate`. Until I unlock it, the agent can only read. Let's triage. The agent reads the issue, sees the blocked-by link in the graph, and drafts its verdict — but the structural write, the priority change, is refused. It tells me in plain English: click `Ship it`. I click the gate, it flips to unlocked, I re-run triage, and just like that: the priority chip in Jira has moved, and the triage note is in the comments. That's the whole loop — agent proposes, human ships."

**Cuts:** zoom on each UI element as named. Hold 2s on the priority chip change. Do not speed up the "Running triage…" wait.

---

## Segment 4 — Under the hood — [2:00 → 3:15]  (~170 words)

**On screen:**
1. **2:00** Terminal tab: `curl` hit on `tools/list` (or the captured JSON in an editor window if the live call is flaky). Scroll slowly across the tool names: `atlas.triage_issue`, `atlas.draft_code_review`, `atlas.build_test_plan`, then the `atlas.jira_*` primitives.
2. **2:30** Split screen (or quick cuts): code editor open at `src/lib/agent-loop.ts`, zoom on the gate condition:
   ```ts
   if (tc.name === "jira.update_issue" && !ctx.shipItConfirmed) { ... blocked ... }
   ```
3. **2:50** Zoom to the three env vars in `rovo-agent.ts` (`ATLAS_LLM_BASE_URL` / `API_KEY` / `MODEL`) and the manifest's `remotes:` block pointing at `api.groq.com`.
4. **3:05** On-screen text lower-third: **"Groq llama-3.3-70b · $0.59 in / $0.79 out per 1M tok · full triage run ≈ $0.0001"** (free tier during the demo → effectively $0).

**Voiceover (audio):**
> "Under the hood it's a Forge app: a named `Rovo agent`, function handlers, and an MCP webtrigger. The panel isn't calling `Rovo` at all — it POSTs `JSON-RPC` straight to the webtrigger, and the server answers with nine tools: the three skills, plus `Jira` primitives any `MCP` client can use. So `Junie`, `JetBrains Air`, or `Claude` can drive the same agent from outside Atlassian. The gate you saw is one `if`-statement at the tool boundary — before any network call leaves the kernel. Not a prompt trick: a unit test proves the blocked path never touches `Jira`. And the `LLM`? Bring your own: three environment variables, one `fetch` to an OpenAI-compatible endpoint. Today it's Groq's `Llama 3.3` 70B. A full triage run is a few thousand tokens — roughly a tenth of a cent. No Forge `LLM` credits. No model lock-in. Swap the variable, swap the model."

(Note: "ninth tool" phrasing — say "nine tools" to match the code list.)

**Cuts:** curl scroll 30s → code zoom 35s → lower-third 10s.

---

## Segment 5 — Demo data, from the terminal — [3:15 → 3:45]  (~65 words)

**On screen:** Terminal at repo root. **Do not run it live** (data already exists — though it's idempotent, a live re-run during recording risks a 5–10s wait). Instead replay the recorded terminal capture of:
```
$ JIRA_BEARER_TOKEN=*** node scripts/bootstrap-demo.mjs
ℹ Bootstrap starting…
ℹ Created project ATLS (id=…)
ℹ Component "Frontend" … "API" … "Testing"
ℹ Created epic: ATLS-…
ℹ Created ticket: ATLS-… (API)
ℹ Created ticket: ATLS-… (Bug)
ℹ Linked: ATLS-… → ATLS-… (is blocked by)
✓ Demo data ready
```

**Voiceover:**
> "No manual setup for judges or teammates. One script hits `Jira`'s REST API: it creates the `ATLS` project, three components, the Epic, the API ticket, the Bug, and the `is-blocked-by` link that makes the triage interesting. Re-runnable, idempotent, ten seconds. The same thing the `Set-up demo data` button does in the panel — one path from code or UI."

**Cuts:** single terminal shot, scroll at normal speed, stop on the "Demo data ready" line.

---

## Segment 6 — Closing — [3:45 → 4:30]  (~100 words)

**On screen:** Split: left = the Bug ticket in Jira (priority chip changed + triage comment visible in the comment stream); right = terminal with:
`npx tsc --noEmit` → 0 errors, then `npx vitest run` → **9/9 passed in < 300 ms**.
Hold the split for 5s. Fade to black. End card (2s): **"Atlas · Codegeist 2026 · GitHub: <repo-url>"**.

**Voiceover:**
> "Here's where it stands: the bug is triaged with the human on record, the priority is what a human approved, and the comment is on the issue. Nine tests, all green, under three hundred milliseconds — the gate, the `MCP` wire format, the `TWG` consumption. What's next: a `Forge` Marketplace listing, batch triage across a whole board, and test plans that cite the Epic's design docs in Confluence. Atlas: an agent that reads the graph, proposes the change, and waits for your `Ship it`. Built for the `Codegeist 2026` 'AI agents in the workplace' theme. Code's in the repo — go gate it."

**Cuts:** split 40s → end card 5s. End exactly at 4:30; a 4:35 landing is still safe. Do not exceed 5:00.

---

## Word count + timing check

| Segment | Time | VO words | Target time @ 140 wpm |
|---|---|---|---|
| 1 Hook | 0:00–0:15 (15s) | 34 | 15s |
| 2 Problem | 0:15–0:45 (30s) | 71 | 30s |
| 3 Walkthrough | 0:45–2:00 (75s) | 158 | 68s (+7s UI wait / chip-change hold) |
| 4 Under the hood | 2:00–3:15 (75s) | 152 | 65s (+10s code scroll hold) |
| 5 Demo data | 3:15–3:45 (30s) | 66 | 28s |
| 6 Closing | 3:45–4:30 (45s) | 96 | 41s |
| **Total** | **4:30** | **~577** | **~4:55** (with UI holds) |

The script is deliberately slightly under the 4:30 mark on pure voiceover so the UI waits (triage latency, curl scroll, chip change) land inside the segment budget without pushing past 4:30. If a take runs over, cut per the cut order below.

**Cut order if short on time (never extend):**
1. Segment 4 lower-third (drop the "≈ $0.0001" card — say it verbally)
2. Segment 5 (drop the "idempotent, ten seconds" clause)
3. Segment 2 last sentence ("Agents are getting into Jira…")

## Ownership

| Who | Does |
|---|---|
| **Main session (agent)** | Opens the exact URLs, hovers, clicks per the cuts list, keeps the terminal clean, owns the curl + tsc/vitest takes |
| **Human** | Hands-free screen recording, mic, one pass; uploads to YouTube and flips it public; pastes the link into `DEVPOST.md` |

## Fallbacks

- **Live triage latency too long on camera (>15s):** pre-stage by running triage once before recording so Jira is warm; or pre-record the blocked take and cut the "Running triage…" time in post.
- **Tunnel dies mid-take:** `forge tunnel` restart is ~20s; do a sound bite ("alright, reconnecting") or pause between takes.
- **Panel shows a stale/fallback MCP URL:** the resolver provides the dynamic URL per install; if the panel errors, the agent redoes tunnel + install (data survives — data lives in Jira, not the tunnel).
- **No-voiceover fallback (if the mic is unusable):** screen-only with on-screen text per segment; still meets "<5 min public YouTube" but loses presentation points — last resort.