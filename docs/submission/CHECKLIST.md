# Atlas — Dec 15 / Dec 19 Runbook

Two hard milestones. Deadlines are PST. The video must be public **before** the DevPost form is filled out (DevPost validates the link at Submit).

---

## Milestone A — Dec 15 (Day 10): Demo video public

**Goal:** 4:30 public YouTube video of the Atlas demo, URL pasted into `DEVPOST.md`.

### A1. Day D-1 (Dec 14) — agent/main session prepares the set (2–3 h)

| # | Owner | Step |
|---|---|---|
| A1.1 | agent | `forge deploy --non-interaction development` (fresh deploy of v3.8.0 — no code changes, just make sure the tunnel target is current). |
| A1.2 | agent | `forge tunnel` in the background. Wait for "tunnel connected" and a green `GET /health` 200 from the `health-endpoint` webtrigger. |
| A1.3 | agent | Verify demo data exists on `one-atlas-cdgn.atlassian.net`: TD (Tally Dev) project, Epic, API Standard ticket, Bug, `is blocked by` link. If anything is missing: `JIRA_BEARER_TOKEN=*** node scripts/bootstrap-demo.mjs` (idempotent). If the token has expired, the human generates a fresh one at `id.atlassian.com/manage-profile/security/api-tokens` and pastes it to the agent. |
| A1.4 | agent | Warm the panel: open the Bug ticket, confirm the Atlas panel loads (resolver + MCP URL resolve), run **Triage** once in BLOCKED state (confirm the `❌` refused-write summary renders), unlock the gate, run **Triage** again (confirm `✅` + priority chip change in the issue view). **This is the exact sequence the video will record — do it once to kill any cold-start surprises.** |
| A1.5 | agent | Record the 3 "pre-take" clips the script wants pre-rendered: (1) `tools/list` curl output (or screen-capture ready), (2) `npx tsc --noEmit` → 0 errors, (3) `npx vitest run` → 9/9 < 300 ms. |
| A1.6 | agent | Silence everything: Focus on the human's machine, notifications off on the recording screen, browser tabs trimmed to only: Tab A (TD board), Tab B (Bug ticket with panel), Terminal (repo root). |
| A1.7 | agent | Send the human the final packet: this runbook §A2, `VIDEO-SCRIPT.md`, the two tab URLs, and the MCP curl one-liner. |

### A2. Day D (Dec 15, morning) — human records (≈1 h)

| # | Owner | Step |
|---|---|---|
| A2.1 | human | Recorder open, one pass. **Human does not drive the mouse** — the agent (or human, if the screen-share direction is reversed) follows `VIDEO-SCRIPT.md` segment by segment. |
| A2.2 | agent | Drives: opens Tab A → Tab B, points at each named UI element at the right timestamp, clicks `◎ Triage Issue` / the gate / `⚙️ Setup Demo Data` exactly as scripted, replays the terminal bootstrap clip. Keeps the chat window out of frame. |
| A2.3 | human | Talks the voiceover off the script. If a line is garbled: mark it, keep rolling; fix in edit. |
| A2.4 | human | If a segment overran: **stop and cut the next segment**, never extend (5:00 hard limit). |
| A2.5 | human | Stop recording at the end card (≈4:30). |

### A3. Day D (Dec 15) — edit + upload (1–2 h)

| # | Owner | Step |
|---|---|---|
| A3.1 | human | Cut to the cut list in `VIDEO-SCRIPT.md`. Total ≤ 4:50. |
| A3.2 | human | Upload to YouTube as **Draft** first. Title: `Atlas — Human-Gated Forge Rovo Agent for Jira (Codegeist 2026)`. Description: paste the 5-paragraph block from `DEVPOST.md` §"Reusable 5-paragraph block". Tags: `codegeist2026`, `forge`, `jira`, `rovo`, `mcp`. |
| A3.3 | human | Preview 3 times: start, mid (gate flip), end. Confirm audio level, no notification popups, no "Running triage…" freeze > 15s. |
| A3.4 | human | **Set to Public.** Copy the `https://youtu.be/…` URL. |
| A3.5 | human | Paste the URL into `docs/submission/DEVPOST.md` under ## Video (replace the `XXXXX` placeholder). |
| A3.6 | agent | Reads `DEVPOST.md`, confirms the URL is a real public YouTube watch URL (fetch-able, no "private" page). Confirms length reported by YouTube < 5:00. |
| A3.7 | human | ✅ **Milestone A done.** Everything the video shows is reproducible from the links + bootstrap script. |

**Slack rule:** if the video is not public by **Dec 16 12:00 PST**, run the fallback ladder from `VIDEO-SCRIPT.md` (screen-only, cut Segment 4 lower-third, etc.) rather than slip — the video is an input to Milestone B.

---

## Milestone B — Dec 19 (Day 14): DevPost Submit

**Goal:** DevPost form complete, Submit clicked, confirmation screenshot saved. Hard deadline **Dec 22, 12:00 PM PST** — Dec 19 is our self-imposed 3-day safety margin for "the link 404s" / "I misspelled a required field" surprises.

### B1. Dec 19 morning — agent assembles the form content (30 min)

| # | Owner | Step |
|---|---|---|
| B1.1 | agent | Re-read `docs/submission/DEVPOST.md`. Assemble the exact text blocks to paste: **Title** (104 chars), **Summary** (2070 chars), **Video URL** (from A3.5), **What it does**, **How it works**, **What makes it unique**, **Tech stack**, **Road to future**. |
| B1.2 | agent | Cross-check the form fields DevPost actually asks for that day (form sometimes adds a "Tags" field or a "Teammates" field) and map each content block to a field. |
| B1.3 | agent | Verify the repo link: the private repo / gist URL to paste into the "Code" field. If the repo is still private, switch it to public on DevPost's "make public at submission" step. |
| B1.4 | agent | Verify the YouTube URL again (play 10s, confirm < 5 min, confirm public). |
| B1.5 | agent | Save the assembled form to `docs/submission/devpost-form-paste.md` (one file, top-to-bottom = field order) so the human is doing pure paste, not composition. |

### B2. Dec 19 afternoon — human submits (30 min, one sitting)

| # | Owner | Step |
|---|---|---|
| B2.1 | human | Open DevPost, find the **Codegeist 2026** listing, start a new submission. |
| B2.2 | human | Paste top-to-bottom from `devpost-form-paste.md`. Do **not** retype. |
| B2.3 | human | Add the team members' emails (if any). |
| B2.4 | human | Check "I agree to the terms" etc. |
| B2.5 | human | Click **Submit** (not Save Draft). |
| B2.6 | human | Screenshot the confirmation page → save to `docs/submission/screenshots/submit-confirmation-<date>.png`. |
| B2.7 | human | Paste the confirmation URL (if DevPost gives one) into `docs/submission/` as `SUBMITTED.txt` with the timestamp. |

### B3. Dec 19 evening — agent verifies

| # | Owner | Step |
|---|---|---|
| B3.1 | agent | Read `SUBMITTED.txt`. Fetch the confirmation URL, confirm "Submission received" (or equivalent). |
| B3.2 | agent | Spot-check the public submission page (if DevPost shows one live): title, summary, video URL all render. |
| B3.3 | agent | If anything is wrong: DevPost allows edits until the hard deadline (**Dec 22, 12:00 PM PST**). The agent rewrites the broken field, the human re-saves. Budget: 30 min. |
| B3.4 | agent | ✅ **Milestone B done.** Hard deadline buffer: 3 days. |

---

## Abort / risk table

| Risk | Trigger | Response | Owner |
|---|---|---|---|
| Tunnel dies during recording | "tunnel disconnected" in terminal mid-run | Pause, restart `forge tunnel` (20s), narrate "reconnecting" or re-roll the segment. Data is in Jira, not the tunnel — nothing is lost. | agent |
| LLM (Groq) free tier rate-limit during the warm run | `429 Too Many Requests` in the panel result text | Wait 60s, retry. If persistent, switch `ATLAS_LLM_MODEL` to a cheaper model for the demo run and re-deploy; the script's cost line (Segment 4) still holds. | agent |
| Demo data missing/inconsistent | A1.3 check fails | Re-run `scripts/bootstrap-demo.mjs`; it's idempotent. If the token is dead, human mints a fresh one and hands it over. | agent |
| Video over 5:00 after edit | A3.3 preview shows ≥ 5:00 | Cut segments per the "cut order" in `VIDEO-SCRIPT.md` (Segment 4 lower-third → Segment 5 → Segment 2 last sentence). Do **not** re-record. | human |
| DevPost form field not covered by `DEVPOST.md` | B1.2 discovery | Agent fills the new field on the spot from `DEVPOST.md` source sections; if there's genuinely no source content (e.g. "Demo link"), point it at the same YouTube URL or the deployed app URL `https://one-atlas-cdgn.atlassian.net/plugins/servlet/...` (the agent resolves the exact panel URL from the install). | agent |
| YouTube URL private on Submit day | B3.2 fetch shows "This video is unavailable" | Human flips it to Public 10 min before Submit (A3.4 in reverse). | human |
| Human can't record by Dec 15 18:00 PST | A2 not started by the deadline window | Fall back to the **no-voiceover version** (`VIDEO-SCRIPT.md` fallback #4): screen-only + on-screen text. Still meets "<5 min public YouTube". | human + agent |
| **Absolute worst case** | No public video at all by Dec 19 | Submit with a **Loom public link** instead — DevPost accepts any public video URL, not just YouTube. Same 5-min limit. | human |

---

## Single source of truth

- All copy lives in `docs/submission/DEVPOST.md` (paste-ready fields).
- All screen direction lives in `docs/submission/VIDEO-SCRIPT.md` (segment-by-segment, with pre-flight + cuts).
- This runbook owns **who, when, what**. If the copy and this file disagree on a date, this file wins; if the copy and the code disagree on a fact, the code wins.

**Dates:** Dec 15 = video public. Dec 19 = DevPost Submit. Dec 22, 12:00 PM PST = absolute hard deadline (do not plan against this — it carries zero slack).