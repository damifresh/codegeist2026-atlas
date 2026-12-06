# Atlas — Demo Video Script (<5 min)

**Recording date target:** day 10 (Dec 15) of 17
**Recorder:** human (voiceover + screen capture)
**B-roll + cut list:** ACRA prepares by day 9
**Target length:** 4:30 – 4:50 (must be < 5:00)
**Public on YouTube by:** end of day 10.

---

## Pacing rule

Each section has a **time budget**. If you're over budget on a section,
cut the next one. Do NOT extend. The 5-min limit is hard; DevPost rejects
over-length videos.

---

## Section 0 — Cold open (0:00 – 0:15)

**On screen:** A Jira issue (any real-looking issue — you can use one from
your own board, or a mock one I'll create for you). The issue summary
reads something like "Add CSV export to customer portal." Status: To Do.
No agent activity yet.

**Voiceover:**
> "This is a Jira issue. It has a summary, a description, and an epic link.
> And right now, nobody has done anything with it."

**Visual cue:** Mouse hovers over the issue but doesn't click.

**Time budget:** 15s

---

## Section 1 — The trigger (0:15 – 0:35)

**On screen:** Click the issue. The Atlas panel (or Rovo icon) appears.
Click "Run Atlas → Build test plan."

**Voiceover:**
> "So I assign Atlas — a named remote agent that's plugged into Rovo —
> to this issue, and I pick the 'build test plan' skill."

**Visual cue:** The Atlas panel slides in. The skill selector shows
the three skills. Click "Build test plan."

**Time budget:** 20s

---

## Section 2 — Grounding in the TWG (0:35 – 1:15)

**On screen:** The agent starts. Show the issue's summary, description,
and epic link in a split pane. Then show a "TWG context" panel that
populates: the epic, the linked design ticket, the components, the labels.

**Voiceover:**
> "Before the agent writes anything, it grounds itself in the Teamwork
> Graph. It reads the linked epic, the design ticket this issue is
> blocked on, the components, and the labels. That context gets injected
> into the LLM prompt so the test cases actually reference the workstream
> they belong to."

**Visual cue:** The TWG panel fills in. You can annotate with arrows
pointing from "epic: Implement Customer Portal" to the design ticket.

**Time budget:** 40s

---

## Section 3 — The agent works (1:15 – 2:00)

**On screen:** A terminal-style trace (I'll pre-render this; it's the
`AgentTrace` JSON from the test, trimmed). Show:
- `model` → LLM emits `jira.get_issue`
- `tool_ok` → issue snapshot returned
- `model` → LLM emits `jira.add_comment` with the full test plan
- `tool_ok` → comment posted
- `final` → "Test plan posted as a comment."

**Voiceover:**
> "The agent calls the issue, sees the TWG context, and drafts a
> Given/When/Then test plan. It's a comment — it doesn't edit the issue,
> doesn't change status, doesn't touch the priority."

**Visual cue:** Scroll through the trace, stop on the `final` line.

**Time budget:** 45s

---

## Section 4 — The gate (2:00 – 2:45)

**On screen:** Now switch to a DIFFERENT issue — this one you want to
triage. Click "Run Atlas → Triage." The agent produces a triage note.
Now click "Apply to issue" — and the UI shows a **"Ship it"** button.
Don't click it yet.

**Voiceover:**
> "Here's where Atlas is different from the other agent entries. When
> the agent wants to *write* — change the priority, set a label — it
> doesn't just do it. The write is gated. The UI surfaces a 'Ship it'
> button, and I have to click it. Until I do, the write is refused."

**Visual cue:** The gate fires. A small panel says "BLOCKED: jira.update_issue
requires human confirmation." The button says "Ship it."

**Time budget:** 45s

---

## Section 5 — The write (2:45 – 3:15)

**On screen:** Click "Ship it." The gate re-runs with `shipItConfirmed: true`.
The issue's priority field visibly changes (e.g., from "Medium" to "Blocker").
A "Forge Agent Log" line appears at the bottom: "Atlas: priority → Blocker,
2026-12-XX 10:42."

**Voiceover:**
> "I click Ship it. The gate re-runs with the confirmation flag. The
> priority changes from Medium to Blocker. And there's an audit row —
> who did it, when, what changed. That's the whole loop."

**Visual cue:** The priority chip changes color. The audit row is visible.

**Time budget:** 30s

---

## Section 6 — The MCP bridge (3:15 – 4:00)

**On screen:** Switch to a Claude Desktop / Junie / VS Code window.
Show the MCP client with a tools list that includes `atlas.*` tools.
Pick `atlas.build_test_plan`, pass an issue key. The tool returns the
test plan text.

**Voiceover:**
> "The same three skills are also exposed as MCP tools — JSON-RPC 2.0,
> protocol 2025-03-26. Any MCP client can call them. This is the path
> that earns the 'Best Atlassian MCP' bonus: we're not just *using*
> Atlassian's MCP server, we're *exposing* one."

**Visual cue:** The MCP client tools/list shows `atlas.triage_issue`,
`atlas.draft_code_review`, `atlas.build_test_plan`.

**Time budget:** 45s

---

## Section 7 — Close (4:00 – 4:45)

**On screen:** Split the screen: left = the Jira issue with the test plan
comment visible, right = a terminal with `npx vitest run` showing 9/9 pass.

**Voiceover:**
> "Atlas is a Forge app. Three skills. A human gate on every write.
> Zero calls to any Forge LLM — it runs on YOUR OpenAI-compatible endpoint.
> And it's tested. Nine tests, all green, sub-300-milliseconds. Code is
> in the repo. That's Atlas."

**Visual cue:** Hold on the split for 5 seconds. Fade to black.

**Time budget:** 45s

**Total: 4:45 (within the 5:00 limit)**

---

## B-roll I'll capture (by day 9)

1. **Screen capture of the Jira issue** (any real-looking one from your
   board, or a mock I'll build for you) — 10s
2. **Screen capture of the Atlas panel** with the skill selector — 5s
3. **The TWG context panel** populated — 10s
4. **The AgentTrace JSON** from a real run (I'll run the test and dump
   the trace) — 15s
5. **The ship-it button** firing and the blocked message — 5s
6. **The priority chip changing** + the audit row — 5s
7. **The MCP client tools/list** with the `atlas.*` tools — 10s
8. **`npx vitest run` output** (9/9 green) — 5s
9. **`npx tsc --noEmit`** (0 errors) — 3s

Total B-roll: ~68s. Most sections will use 1-2 clips.

## Cut list (hand-off to you on day 9)

| Section | Time | Primary B-roll clip |
|---|---|---|
| 0 | 0:00–0:15 | Clip 1 (Jira issue) |
| 1 | 0:15–0:35 | Clip 2 (Atlas panel) |
| 2 | 0:35–1:15 | Clip 3 (TWG panel) |
| 3 | 1:15–2:00 | Clip 4 (AgentTrace) |
| 4 | 2:00–2:45 | Clip 5 (ship-it blocked) |
| 5 | 2:45–3:15 | Clip 6 (priority change) |
| 6 | 3:15–4:00 | Clip 7 (MCP client) |
| 7 | 4:00–4:45 | Clip 8 + 9 (test output) |

## What I need from you to record

1. You record the screen on any OS. Voiceover can be a podcast mic,
   a laptop mic, or even phone recorded separately and mixed in.
2. One pass is fine. I'll edit.
3. If a section doesn't fit its time budget, cut the next one — do NOT
   extend. The 5-min limit is hard.
4. Upload to YouTube as "Unlisted" first, then set to "Public" when
   you're ready to submit (or public immediately — DevPost just needs
   a working link).

## What I'll do by day 9

- Capture all 9 B-roll clips
- Render the AgentTrace from a real run of the test-plan skill
- Produce a cut list + timecode sheet for each section
- If you don't record by day 10: I'll produce a **no-voiceover version**
  (screen only, with on-screen text for each section) as a fallback.
  A silent video will lose presentation points but still meets the
  "< 5 min public YouTube" requirement.

---

*Script v1 — Dec 6. Waiting on: (1) Developer Space, (2) a real Jira
project to demo against, (3) your voiceover capability preference.*