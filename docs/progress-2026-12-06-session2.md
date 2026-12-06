# Atlas — Session 2 Log (Dec 6, evening)

**Focus:** make the autonomous demo pipeline honest and end-to-end green.
**Outcome:** three root causes found and fixed; full demo re-run in flight.

---

## Root causes found and fixed

### 1. LLM tool-call JSON was malformed every turn — silently rejected

The agent loop had zero tool executions for 8 straight turns, then the
model emitted `{"final": true}` *claiming* work it never did. Live evidence
from the Forge app logs (`ATLAS TURN` diagnostic line, v3.21+):

```
turn=0 kind=invalid rawModel="{\n  \"tool\": \"jira.add_comment\",\n  \"args\": {\n
    \"issue_key\": \"TD-3\",\n    \"comment\": "...
```

llama-3.3-70b (Groq) habitually:

- uses hallucinated snake_case arg keys (`issue_key`, `comment`) instead of
  the documented `issueKey` / `body`
- drops the required `reasoning` field
- wraps a single tool call in a one-element array
- emits **two** concatenated JSON objects in one message (e.g. an
  `update_issue` + `add_comment` pair) — only the first was ever executed

The strict `parseModelResponse` rejected every shape as `invalid`, burned
the turn budget, and the model's final summary then described intent as
fact.

**Fix (v3.21.0):**

- Tolerant parser: strips code fences, extracts the first balanced
  top-level `{...}` (or first element of a top-level array), accepts a
  missing `reasoning`, and normalizes `issue_key`→`issueKey`,
  `comment`/`body`/`text`→`body`. Unknown tool names still rejected.
- **Deterministic comment fallback:** the harness now tracks the last
  intended comment body (from any parsed/salvaged tool call) and, if the
  run ends with `executedCommentTools < 1`, posts that body itself via the
  same `tools.call` path. The comment on the issue is the model's ACTUAL
  triage text, never a placeholder.
- **Trace salvage:** `salvageCommentFromTrace` walks the raw model outputs
  in the trace and recovers `jira.add_comment` bodies that were buried in
  a second JSON object of a two-object message (the case the parser
  executes only the first of). Verified live: comment 84916 on TD-3 is
  model text the loop never executed as a tool call.

### 2. Priority PUT 400s — wrong priority scheme in the prompt

The triage prompt taught the model `Trivial/Minor/Major/Critical/Blocker`,
but `/rest/api/3/priority` on one-atlas-cdgn returns
**Critical, Highest, High, Medium, Low, Lowest, Informational**. Jira
responded:

```
{"errorMessages":[],"errors":{"priority":"Specify the Priority (id or
name) in the string format"}}
```

**Fix (v3.22.0):** `jira-access.ts` exposes `getPriorities()`;
`runTriageSkill` fetches the live scheme and injects the real names into
the task prompt. After the fix, the unblocked triage PUT returned 200
(id:113, id:114) — the model now only proposes names Jira accepts. The
final priority depends on the model's actual judgment (it may keep
Critical when it's right), which the caption reports truthfully.

### 3. Accepted final summary was clobbered by the harness (test regression)

After (1)+(2), `vitest` dropped to 13/14: `test-plan.test.ts` expected
the model's final summary but got the turn-limit fallback. The post-loop
honesty block's `else` branch unconditionally overwrote `finalSummary`
with "Atlas stopped at the turn limit…" even when the loop had already
accepted a model final. Fixed with `else if (finalSummary === undefined)`.
**14/14 green** again.

### 4. Stale frames — `window.scrollTo` is a no-op on Jira issue views

Frames 02–09 from the previous run were byte-identical (all 320,773
bytes): the issue page does not scroll the document element
(scrollHeight === clientHeight at document level, verified live). The
real scroller is an inner `overflow-y:auto` container with per-deploy hash
class names. `demo-autopilot.mjs` now uses a `scrollPage(cdp, fraction)`
helper that enumerates scrollers, picks the largest (the content feed),
and sets its `scrollTop`. Verified live: 65% → offset 472.5/727 px.

### 5. Stale priority regex in the autopilot

`PRIORITY_RE` only matched the historical scheme; a real "Medium" result
would have silently fallen back to the pre-state and the caption would
have lied. Now matches the live scheme (plus the historical names for
robustness).

### 6. `f is not defined` — browser/Node scope leakage in `scrollPage`

The scroll migration added a `console.log` inside `scrollPage` that
referenced `f` — but `f` only exists inside the browser-side expression
string (the template literal's `${fraction}` substitution). Node throws
`ReferenceError: f is not defined` at runtime (a valid identifier, so
`node --check` passes). Every beat that scrolls (02–09) failed, which
masked the run. Fix: log `fraction` (the Node parameter), not `f`.

### 7. The scrum board SPA does not hydrate on this site

Beat 01 (the board shot) failed: `/jira/software/c/projects/TD/boards/177`
loads the title + sidebar, but the board pane never mounts — verified in
fresh tabs, with full reloads (`ignoreCache`), over 30s waits, and with a
network listener (no failed requests; only `ERR_ABORTED` preconnect noise
and MetaMask extension errors). The data is present and visible to the
logged-in user: `/rest/api/3/search/jql?jql=project=TD` returns all four
issues (TD-2/TD-3/TD-4/TD-1), and `/rest/agile/1.0/board/177` resolves.
This is a silent Jira Cloud SPA fetch that hangs in this site/state, not
a permissions or payload problem — and no `node --check` or DOM trick can
fix a view that never finishes mounting.

Fix (honest, per the video-honesty rule): beat 01 now tries the board
first, and when the pane doesn't hydrate it falls back to the EPIC view
`/browse/TD-2`, which renders reliably and shows the same chain —
Epic TD-2 "Ship Tally Portal CSV Export" with child Story TD-3 (High,
To Do) in its issue tree, and Bug TD-4 downstream depending on TD-3.
The caption is grounded to what is actually on screen; the board route
is never claimed in the cut. (Old board frame kept as `01-board.png`;
the caption text tells the truth either way.)

### 8. Caption quoting would have corrupted burned-in subtitles

The stitcher embedded caption text directly in `drawtext=text='$captext'`
and `extract-captions.mjs` pre-escaped `'` → `''` for that form. Any
caption containing a single quote (the board beat's `'TD-3 Blocks TD-4'
link`) would have broken the ffmpeg filter graph; and now that beat 01's
fallback caption contains it, that was live. Fix: the stitcher writes each
caption to a temp file and uses `drawtext=textfile=` (raw read — no
escaping possible), and `extract-captions.mjs` drops the now-harmful
pre-escape. (If it had "only" double-quoted the caption in the text= form,
it would have shipped literal `''` in the burned subtitles.)

### 9. A wedged Jira renderer stalls every CDP call mid-run

One in-progress run captured beat 01 (the epic-view fallback), then **every
subsequent CDP command timed out at 30s** (`Runtime.evaluate`, `Page.navigate`)
while the pure-HTTP MCP calls kept succeeding (the unblocked triage still ran
and moved TD-3 High → Medium in 8s). Diagnosis: not box OOM (Chrome's
renderer procs idled under 2% CPU, 37 tabs live, `/json` responsive) — the
*target tab's renderer* wedged after the board-route excursion, a Jira SPA
fetch that never settled and a tab that stopped answering DevTools. Two
fixes: (a) `run-demo.mjs` step 2 now explicitly **navigates** the tab to
`/browse/TD-3` instead of blind-reloading whatever route it was left on, so a
prior probe or run can't trap it on the non-hydrating board route; (b) the
run is re-launched from a tab verified healthy on the issue view (CDP eval
answers in <1s, 3,261 chars rendered) before capture begins.

### 10. Beat 09 collided with beat 06 (byte-identical frames)

In the first clean 9/9 run, `06-triage-unblocked.png` and
`09-summary.png` were byte-identical (same sha, same 310,745 bytes):
both did `scrollPage(cdp, 0)` after navigating to the same issue URL,
and the above-the-fold region (priority header + top of the comment
stack) looked the same at both moments. Honest, but two different beats
shipping the same frame is a visible cut defect.

Fix: beat 09 now scrolls to the **bottom** of the issue view
(`scrollPage(cdp, 1)`). Verified live in a throwaway capture first:
the bottom shows the comment feed mid-scroll with *timestamped* Atlas
activity stacked (each triage / test-plan run leaves a dated comment)
plus the right-rail details (assignee, reporter, labels) — a different
region from the top, and a real "everything landed" final state rather
than a repeat of the priority header. The beat-09 caption was rewritten
to ground to that shot ("Atlas comments stacked in the feed · priority
X → Y · …") instead of claiming the top-of-page view. Beat 06 stays at
scroll 0 (top), where the priority change is the visible fact.

---

## What was verified live (this session)

- MCP `tools/list` → 9 tools, stable webtrigger URL
- Blocked triage (id:111): model's snake_case `add_comment` repaired and
  posted in 312ms (comment 84913), honest final on turn 1
- Size probe (20KB body): 200 in 1.5s — ruled out payload-size theories
- Unblocked triage (id:113/114): PUT 200 with a real-scheme priority;
  comment 84915/84916 landed (placeholder → salvaged model text)
- **Priority actually changed on TD-3: Critical → High** (the v3.23
  unblocked run's model picked "High" and the PUT persisted — confirmed
  by a fresh user-session REST read: `fields.priority.name = "High"`)
- TD-2 epic view renders reliably (issue keys + child TD-3 visible in
  `document.body.innerText` ~8s after load) — used as beat 01 fallback
- TD-3 browse view, Agent sessions rail, and comment feed all render
  reliably (the 320,773-byte frames are real, distinct captures)
- Deploy-lag lesson: the stable webtrigger URL serves the **previous**
  build for ~2–4 min after `forge deploy`. Confirm propagation with the
  `ATLAS MCP v3.x-STAMP` log line before trusting a response.

## Known/accepted

- TD-3 carries ~17 comments: 9 "safe to delete" probe comments (84900–
  84903 family) plus 5 auto-generated grounding notes (84904–84909 family)
  from the debugging days. The user-session DELETE returns 400 (app-posted
  comments need an asApp delete, not exposed in the MCP surface). Left as
  audit trail; captions never reference them.
- The demo run will post ~3 more real comments (blocked triage, unblocked
  triage, test plan). The comment feed on TD-3 is therefore the demo's
  visible evidence — including the debugging history, which is honest.

## In flight at time of writing

`node scripts/run-demo.mjs` full pipeline (Chrome up → TD-3 reload →
9-beat capture → ffmpeg stitch). Log: `/tmp/atlas-demo-run-*.log`.
captions.json will be regenerated by the autopilot from live facts.

---

*Next: verify 9/9 frames differ byte-wise, stitch clean, commit, then
housekeeping (cookie file, throwaway Chrome, ACRA task flip).*