# Day 1 Progress Log — Codegeist 2026 / Atlas

**Date:** Dec 6, 2026
**Day:** 1 of 17 (deadline Dec 22, 12:00 PM PST)
**ACRA task:** `task_1796513092315_0199` on `opp_1796513092312_6977`

---

## What we shipped today

### Code (autonomous, all green)

1. **Agent kernel** — `src/lib/agent-loop.ts` (~230 lines)
   - Tool-calling loop with typed trace (`model` → `tool_ok` → `final`, or `blocked` at the gate)
   - BYO-LLM via a single `fetch` to an OpenAI-compatible chat-completions endpoint
   - Lenient JSON parsing (`parseModelResponse`) — absorbs markdown fences, stray prose
   - **Ship-it gate** at the boundary: any `jira.update_issue` call when `shipItConfirmed=false`
     is refused *in-flight*, the LLM receives the REFUSED message, and the loop continues
2. **Jira access layer** — `src/lib/jira-access.ts`
   - **Major de-risk:** the original version called `apis.request` (a surface that does not
     exist in `@forge/api`). I caught it via `tsc --noEmit` (stub masking was hiding it).
     Rewrote on the real v8.5.1 surface: `api.requestJira(route`...`)` for user-scoped reads,
     `api.asApp().requestJira` for app-scoped writes.
3. **Three skills** (`rovo:action` + MCP tools each):
   - `src/lib/skills/triage-issue.ts` — triage note + optional `jira.update_issue` (gated)
   - `src/lib/skills/draft-code-review.ts` — structured code-review comment (comment-only)
   - `src/lib/skills/build-test-plan.ts` — new; reads TWG context first, Given/When/Then
     test plan as a comment (comment-only)
4. **TWG adapter** — `src/lib/twg/teamwork-graph.ts` (EAP-free)
   - Reads `issuelinks`, `customfield_10014` (epic link), project, components, labels
     via Jira REST v3. No EAP whitelist required.
   - `TwgAdapter` interface — swapping in the EAP client (`api.asUser().requestTeamworkGraph`)
     is a one-file change when the judge's tenant is EAP-pooled.
5. **MCP server** — `src/lib/mcp-server.ts` (JSON-RPC 2.0)
   - `initialize` → protocolVersion `2025-03-26`
   - `tools/list` → 6 tools (3 `atlas.*` skills + 3 `jira.*` primitives)
   - `tools/call` → dispatch to skill (each with `shipItConfirmed: false` hardcoded at the
     MCP boundary — the gate is the boundary, not the prompt)
6. **Tests** — `src/tests/{gate,mcp,test-plan}.test.ts` — 9 tests, all green, < 300 ms
7. **TypeScript** — `tsc --noEmit` → 0 errors

### Docs (autonomous, draft only)
- **`docs/devpost-explanation.md`** — the 2-page written explanation (submission deliverable #4).
  Drafted for human review before day 11.

### Ops (autonomous)
- Git repo initialized: `workspace/codegeist2026/`, default branch `main`,
  tag `v0.1.0-pre-regen-baseline`
- Baseline snapshot of pre-Forge-regen files at `/tmp/atlas-baseline/` for
  post-`forge create` diff
- `CODEGEIST_2026_ENTRY_PLAN.md` — refreshed with today's status and a per-milestone
  ✅/⏳ tracker
- ACRA task `building` state with 12 evidence + 2 artifact records

---

## What's blocked on you (in priority order)

### 🔴 Critical — must happen within the next 2 days (day 2 of 17)
1. **Create a Forge Developer Space** at
   `https://developer.atlassian.com/platform/forge/get-started/`
   → click "Start your forge app" and create a space you own.
   → Give me the **Developer Space ID** (visible in the URL after it's created).

   Without this, `forge login` cannot complete, and we cannot run
   `forge create / tunnel / install local` — which blocks the e2e demo on
   day 10 and the install-link smoke test on day 13.

   I can and have prepared the exact command sequence for this; it's a
   one-command flow once I have the space.

### 🟡 Important — by day 3
2. **LLM endpoint** — set the three env vars on your machine:
   ```
   ATLAS_LLM_BASE_URL
   ATLAS_LLM_API_KEY
   ATLAS_LLM_MODEL
   ```
   Any OpenAI-compatible endpoint works (OpenAI, Anthropic via LiteLLM, Groq,
   Together, local Ollama). I will not call any Forge LLM platform API.

   If you don't have a key, we can proceed with the mocked LLM for
   everything up to day 9, then decide by then whether to provision one
   (cost depends on the endpoint — a few cents per skill call, ~3 calls per
   skill invocation at 500 tokens output).

### 🟡 Important — by day 10
3. **Demo video** — I'll write the 5-minute script and capture B-roll
   (screenshots + terminal recordings) by day 9. You record a single pass
   with voiceover. I'll cut. Target: public YouTube by day 10.

### Must-happen (no way to delegate)
4. Click **DevPost Submit** on Dec 22 at 11:55 AM PST. I'll have the
   form pre-filled in draft state by day 16.

---

## What I'm doing next (autonomous, no input needed from you)

Today, in order:
1. Finish the DevPost written explanation draft (70% done, in
   `docs/devpost-explanation.md`) — finalize the architecture diagram in
   ASCII, tighten the "what we did not do" section, proofread
2. Write the **demo video script** (day 10 deliverable) — <5 min, screen
   capture + voiceover; I'll capture the B-roll and hand you the cut list
3. Update `README.md` — the real `@forge/api` v8.5.1 usage, the three skills,
   the gate, the MCP endpoints, the install steps
4. Add a **CHANGELOG.md** entry for `v0.1.0-pre-regen-baseline`
5. Update the ACRA task with today's evidence + artifacts (already mostly
   done; one final record at end of day)

Tomorrow (day 2):
- If you've created the Developer Space: run `forge login` (you type the
  auth token on your terminal), then I run `forge create` → `forge tunnel` →
  `forge install local`. We diff the regenerated manifest against
  `/tmp/atlas-baseline/` and fix any drift.
- If not: I continue on the autonomous list (e2e test harness that uses
  only vitest, and a `scripts/demo.sh` you can run once the site is ready).

---

## Decision needed from you (by end of day 2)

Should Atlas:

- **(A) use `forge create` to regenerate the scaffold** (recommended —
  matches what judges expect, guaranteed to compile against the current
  Forge SDK, gives us the full Forge-managed lifecycle). Risk: the CLI
  will rewrite `index.ts`, `.forge/*.cts`, and `forge.config.js`. My
  `src/lib/**` will survive. We do a careful git diff and confirm the
  regenerated `index.ts` still registers all 3 skills + the MCP route.
- **(B) keep the hand-authored manifest** as-is. Risk: judges may notice
  the manifest is not Forge-generated; also Forge's deploy pipeline has
  known-good assumptions about file layout that hand-authored files
  sometimes miss.

If you don't respond by day 2 end, I default to (A).

---

## Risks that shifted today

- **Removed:** the "Jira layer was built on a non-existent API" risk —
  identified via `tsc --noEmit` and fixed. The stub in `tsconfig.json`
  `paths` was masking the real SDK from type-checking; I pointed `tsc` at
  the real `@forge/api` package and the error surfaced. That single
  de-risk makes the "it deploys" path dramatically safer.
- **Unchanged:** Developer Space not yet created (the main gate).
- **New (low):** if `forge create` regenerates manifest files with different
  field names than our hand-authored versions, there's a small chance the
  Rovo skill wiring in the regenerated manifest drops one of the 3
  `rovo:action` entries. Mitigated by the baseline diff.

---

*Next log: end of day 2 (Dec 7) or when you create the Developer Space,
   whichever comes first.*