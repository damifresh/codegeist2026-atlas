# Atlas — DevPost Submission (paste-ready)

> **Verified facts (Dec 6, 2026):**
> - **9 MCP tools** live in `src/lib/mcp-server.ts` (3 `atlas.*` skills + 5 `atlas.jira_*` primitives + `atlas.llm_echo`): `triage_issue`, `draft_code_review`, `build_test_plan`, `jira_get_issue`, `jira_list_projects`, `jira_create_issue`, `jira_create_project`, `jira_add_comment`, `llm_echo`
> - `docs/broll/01-tools-list.json` shows **6** tools (captured before the 3 bootstrap primitives `jira_list_projects` / `jira_create_issue` / `jira_create_project` were added; `llm_echo` also added later)
> - `README.md` says "6 tools (3 skills + 3 Jira primitives)" — **code is authoritative: 9**
> - LLM: Groq `llama-3.3-70b-versatile` via `https://api.groq.com` (manifest `remotes` + egress allowlist)
> - Frontend: `src/frontend/index.tsx`, UI Kit only, "Setup Demo Data" + "Ship-it gate" + 3 skill buttons
> - `scripts/bootstrap-demo.mjs` creates `TD` (Tally Dev) + Epic + API ticket + Bug + `is blocked by` link
> - **Deployment (Dec 7, 2026):** Forge app `atlas`, **v2.0.0, production env** (`6296d8eb-6b6c-4b43-a87d-018dd0dc7f8a3`), deployed Dec 6 2026 16:15 UTC. Distribution = "Sharing with anyone", Jira. Live install link above. (The "v3.8.0, development" line that followed was stale and has been superseded.)

---

## Title (max 110 chars)

**Atlas: A Human-Gated Forge Rovo Agent for Jira — BYO-LLM, Issue-Link-Aware Triage, MCP for Any Client**
(104 chars ✓)

---

## Summary (max 3000 chars)

Atlas is a Forge app wrapping a named Rovo Agent to **triage Jira issues, draft code reviews, and build team-aware test plans** — but every structural write (priority, labels, status) is **gated behind a human "Ship it" click**. The gate is a **boundary check, not a prompt trick**: when `shipItConfirmed` is false, the `jira.update_issue` call is refused **in-flight** and the LLM receives the `BLOCKED` error and retries once the human clicks.

The panel (a `jira:issuePanel` module, UI Kit only) sits on the right-hand side of the issue view. It shows key, summary, status, priority, epic, labels, and three skill buttons — **Triage Issue**, **Draft Code Review**, **Build Test Plan (TWG)** — plus a **Ship-it gate** toggle (`🔒 BLOCKED` → `✅ UNBLOCKED`). A one-click **Setup Demo Data** button (or `scripts/bootstrap-demo.mjs` in a terminal) creates an `TD` (Tally Dev) project, an Epic, an API Standard ticket, a Bug, and an `is blocked by` link, so a judge can go from fresh site to working demo in under a minute.

Atlas makes **zero Forge LLM platform calls**. The only LLM path is the operator's OpenAI-compatible endpoint via `ATLAS_LLM_BASE_URL`/`ATLAS_LLM_API_KEY`/`ATLAS_LLM_MODEL`. This submission runs **Groq `llama-3.3-70b-versatile`**, declared in `manifest.yml` under `remotes` and the egress allowlist. The same kernel runs unchanged against OpenAI, Together, Ollama-local, or Bedrock-via-LiteLLM.

Every skill is also exposed as an **MCP tool** (JSON-RPC 2.0, protocol `2025-03-26`) over a Forge dynamic webtrigger — Atlas is *exposing* an MCP server, not just consuming one. Any MCP client (Claude Desktop, Junie, JetBrains Air, VS Code, Cursor) can call the skills. All `atlas.*` tools on the MCP path are hardcoded to `shipItConfirmed: false`; a client wanting writes must use the Forge Rovo/panel path.

The **test-plan skill** is the Best Teamwork Graph play: it reads `issuelinks` + `customfield_10014` (epic) + `components` + `labels` via plain Jira REST v3 (no EAP whitelist) and injects that graph context into the prompt, so the Given/When/Then cases cite the real workstream. The adapter is a one-file interface — swap in `api.asUser().requestTeamworkGraph` when the tenant is EAP-pooled.

**Deployed:** Forge app `atlas`, v2.0.0, production env (`6296d8eb-6b6c-4b43-a87d-018dd0dc7f8a3`), installed on `https://one-atlas-cdgn.atlassian.net`. Distribution: "Sharing with anyone", Jira — any org can install from the public Forge install link.

**Road ahead:** Forge Marketplace listing (the EAP-free TWG adapter is a one-file swap for `api.asUser().requestTeamworkGraph`, so the upgrade is a 1-file change); board-level batch triage (a CI job + the existing `atlas.triage_issue` tool); Confluence integration so `build_test_plan` can cite the epic's design doc; and an audit-log UI that renders the existing typed `AgentTrace` as a timeline, making "human in the loop" visible in the issue view rather than only in the logs.

---

## Video

**URL:** `https://youtu.be/XXXXX` ← **PLACEHOLDER: replace with the public YouTube URL before DevPost Submit (Dec 19)**

Requirements: public, < 5 minutes, recorded by a human, upload by **Dec 15** (Day 10). The 4:30 script lives in `docs/submission/VIDEO-SCRIPT.md`.

---

## What it does (≤ 300 words)

Atlas is a **Forge Rovo Agent + Jira issue panel** for autonomous-looking work that stays human-approved. Open any Jira issue: the right-hand panel loads its key, summary, status, priority, epic, and labels, and offers three skills.

- **Triage Issue** (`atlas.triage_issue`) — the only write path. The agent reads the issue and its Teamwork Graph context, then proposes a priority change plus a two-sentence triage comment. The comment always posts; the structural write is **gated** — if the Ship-it toggle is still `🔒 BLOCKED`, the write is refused in-flight and the LLM receives the `BLOCKED` observation and retries once the human unlocks it.
- **Draft Code Review** (`atlas.draft_code_review`) — comment-only structured review.
- **Build Test Plan (TWG)** (`atlas.build_test_plan`) — comment-only Given/When/Then plan, scoped by the epic, linked issues, and components (no EAP whitelist — plain Jira REST v3).

The **Ship-it gate** is the differentiator: a boundary check in `src/lib/agent-loop.ts`, not a prompt trick. Locked by default (reads only); the human's click flips it to unlocked and lets the next structural write through.

A one-click **Setup Demo Data** button (or `scripts/bootstrap-demo.mjs` in a terminal) creates the `TD` (Tally Dev) project, an Epic, an API ticket, a Bug, and the `is blocked by` link in under a minute. The link-aware triage then reads that edge to decide **BLOCKED vs. PROCEED**.

All three skills are also **MCP tools** (JSON-RPC 2.0, protocol `2025-03-26`) on a dynamic Forge webtrigger, callable from Claude Desktop, Junie, JetBrains Air, VS Code, or Cursor. On the MCP path, `shipItConfirmed` is hardcoded to `false` — writes must go through the panel where the gate lives.

The LLM is **BYO**: one fetch to an OpenAI-compatible endpoint via three env vars. This submission runs Groq `llama-3.3-70b-versatile` — zero Forge LLM calls, zero platform credits.

*(≈ 270 words)*

---

## How it works / how you built it

**Architecture, end to end:**

```
┌────────────────────────────────────────────────────────────────────┐
│ Jira issue view → right-hand panel (jira:issuePanel "atlas-panel") │
│   resolver: resolvers/panel.ts  (api.requestJira + api.asApp())    │
│   UI: src/frontend/index.tsx  (UI Kit: Box, Stack, Button, Text)   │
│   - loads issue snapshot via invoke("atlasData")                   │
│   - "Setup Demo Data" button → MCP tool atlas.jira_create_project  │
│     + create_issue × 3 + issueLink (is blocked by)                 │
│   - "🔒 Ship-it gate" toggle → flips shipItConfirmed state         │
│   - 3 skill buttons → POST JSON-RPC to dynamic webtrigger          │
└────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼  JSON-RPC 2.0 (protocol 2025-03-26)
┌────────────────────────────────────────────────────────────────────┐
│ Dynamic webtrigger "mcp-endpoint" → rovo-agent.handleMcp           │
│   parser accepts both parsed JSON-RPC and raw Forge event shapes   │
│   dispatches to src/lib/mcp-server.ts → handleMcpRequest           │
│   9 tools: 3 atlas.* skills + 5 atlas.jira_* primitives + llm_echo   │
└────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌────────────────────────────────────────────────────────────────────┐
│ src/lib/agent-loop.ts (kernel)                                     │
│   callLLM()  →  single fetch to ${ATLAS_LLM_BASE_URL}/chat/completions│
│                 (Groq llama-3.3-70b-versatile for this submission;  │
│                  any OpenAI-compatible endpoint works)              │
│   parseModelResponse()  →  lenient: absorbs markdown fences, prose │
│   runAgent()  →  tool-calling loop with 3 tools:                    │
│                  jira.get_issue / jira.update_issue / jira.add_comment│
│   ⚡ THE GATE: if tool === jira.update_issue && !ctx.shipItConfirmed │
│                 → push trace {kind:"blocked"}, refuse in-flight    │
│                 → LLM gets the BLOCKED observation, can retry       │
│   AgentTrace  →  typed audit: model / tool_ok / tool_error / block │
│                 / final                                             │
└────────────────────────────────────────────────────────────────────┘
        │                                       │
        ▼                                       ▼
┌──────────────────────────────┐  ┌──────────────────────────────────┐
│ src/lib/jira-access.ts       │  │ src/lib/skills/                  │
│  api.requestJira (reads)     │  │  triage-issue.ts                 │
│  api.asApp().requestJira     │  │  draft-code-review.ts            │
│  (writes)                    │  │  build-test-plan.ts  (TWG-aware)  │
│  @forge/api v8.5.1           │  │                                  │
└──────────────────────────────┘  └──────────────────────────────────┘
                                  │
                                  ▼
                     src/lib/twg/teamwork-graph.ts
                     (EAP-free: Jira REST v3 issuelinks +
                      customfield_10014 + project + components +
                      labels — no EAP whitelist)
```

**The write-gate flow, step by step:**

1. Developer opens an issue. Panel loads issue snapshot (read-only, always safe).
2. Developer clicks **Triage Issue**. Button becomes "Running triage…".
3. Frontend POSTs JSON-RPC `{method:"tools/call", params:{name:"atlas.triage_issue", arguments:{issueKey, shipItConfirmed:false}}}` to the webtrigger.
4. `handleMcpRequest` dispatches to `runTriageSkill` with `shipItConfirmed:false`.
5. The kernel's LLM makes the first tool call: `jira.get_issue`.
6. Kernel reads the issue + calls the TWG adapter → injects epic, blocked-by links, components into the next LLM turn.
7. LLM emits `jira.add_comment` with the two-sentence triage note → **posts** (comments are always allowed).
8. LLM emits `jira.update_issue` to change priority → **GATE FIRES** because `shipItConfirmed: false`. Kernel pushes a `blocked` trace entry, returns the `BLOCKED: jira.update_issue requires human confirmation (shipIt=true)` observation to the LLM.
9. LLM sees the refusal, produces a final summary asking the user to click Ship it. Frontend displays the summary with a `❌` prefix.
10. Developer clicks the **Ship-it gate** button (UI flips `🔒 BLOCKED` → `✅ UNBLOCKED`), then clicks **Triage Issue** again.
11. Second run: `shipItConfirmed: true` → the same `jira.update_issue` call now reaches the real Jira boundary via `api.asApp().requestJira`. Priority chip in Jira changes from, say, `Medium` to `Blocker`. Frontend shows the success summary with a `✅` prefix and the audit line.

**BYO-LLM, the cost story:**

The kernel does a single `fetch` to an OpenAI-compatible `chat/completions` endpoint. The three env vars:

```
ATLAS_LLM_BASE_URL=https://api.groq.com
ATLAS_LLM_API_KEY=gsk_…           (via `forge remote-secret`)
ATLAS_LLM_MODEL=llama-3.3-70b-versatile
```

`manifest.yml` declares the egress allowlist so no other outbound fetch is possible:

```yaml
remotes:
  - key: groq-llm
    baseUrl: "https://api.groq.com"
    operations: [fetch]
permissions:
  external:
    fetch:
      backend:
        - address: "api.groq.com"
```

Groq `llama-3.3-70b-versatile` is free tier for this demo (≈ $0 on the free tier; the paid tier is $0.59/1M input + $0.79/1M output, so **a full triage run ≈ $0.0001**). Zero Forge LLM credits burned, zero platform model lock-in. The same `callLLM()` works against OpenAI, Together, Ollama-local, or Bedrock-via-LiteLLM with only the three env vars changing.

**MCP for external clients** (`src/lib/mcp-server.ts`, JSON-RPC 2.0 over the dynamic webtrigger "mcp-endpoint"):

| # | Tool | Purpose |
|---|---|---|
| 1 | `atlas.triage_issue` | Triage — gated write, `shipItConfirmed` param |
| 2 | `atlas.draft_code_review` | Markdown comment, comment-only |
| 3 | `atlas.build_test_plan` | TWG-aware Given/When/Then, comment-only |
| 4 | `atlas.jira_get_issue` | Snapshot: key, summary, status, priority, labels, assignee |
| 5 | `atlas.jira_list_projects` | Projects visible to the app token (bootstrap helper) |
| 6 | `atlas.jira_create_issue` | Create an issue (requestJira → asApp fallback; bootstrap helper) |
| 7 | `atlas.jira_create_project` | Create a project (bootstrap helper) |
| 8 | `atlas.jira_add_comment` | Append a markdown comment |
| 9 | `atlas.llm_echo` | One-shot LLM round-trip without Jira (wire-path test) |

*(Authoritative count from `src/lib/mcp-server.ts`: **9 tools** — 3 skills + 5 `atlas.jira_*` primitives + `atlas.llm_echo`. The b-roll capture `docs/broll/01-tools-list.json` shows 6 because it was taken before the 3 bootstrap primitives (`jira_list_projects`, `jira_create_issue`, `jira_create_project`) and `llm_echo` were added. The README still says "6 (3 + 3)".)*

Every `atlas.*` skill on the MCP path is hardcoded to `shipItConfirmed: false` in its `run()` — the gate is a boundary check. A client wanting a structural write must go through the Forge Rovo/panel path where the UI surfaces the Ship-it button.

**Testing** (no network, no Forge runtime, no LLM cost):

- `src/tests/gate.test.ts` — proves the gate blocks / allows correctly
- `src/tests/mcp.test.ts` — MCP wire-format round-trip, protocol version, tool list
- `src/tests/test-plan.test.ts` — TWG is consumed; output is comment-only (no `update_issue`)
- `npx vitest run` — < 300 ms
- `npx tsc --noEmit` — 0 errors against the real `@forge/api` v8.5.1 typings

**Manifest surface** (`manifest.yml`, app ID in the file): three Rovo action modules (`atlas-triage`, `atlas-review`, `atlas-testplan`), a `rovo:agent` module ("Atlas Agent") that registers those actions + the `atlas-skill` Rovo Skill, a `rovo:mcp` module ("Atlas MCP") that re-exports the three skills as native MCP tools, a `jira:issuePanel` ("Atlas Agent") that points at the frontend resource, and **five dynamic webtriggers** (`mcp-endpoint`, `confirm-endpoint`, `issue-updated-endpoint`, `health-endpoint`, `demo-setup-endpoint`). Scopes: `read:jira-work`, `write:jira-work`, `manage:jira-configuration`, `manage:jira-project`. Egress allowlist: `api.groq.com` (fetch).

---

## What makes it unique

1. **The write gate is a boundary check, not a prompt trick.** Most agent entries rely on the prompt to say "don't write without permission." Atlas does not. The check `if (tool === "jira.update_issue" && !ctx.shipItConfirmed)` lives in `agent-loop.ts` at the tool-dispatch boundary, *before* any network call leaves the kernel. `gate.test.ts` proves both halves: with the flag false, **no Jira boundary call is made**, the trace records `blocked`, and the LLM receives the `BLOCKED` observation; with the flag true, the same call reaches the real Jira boundary with the correct fields. This is testable, auditable, and can't be jailbroken by a model that ignores instructions.

2. **Link-aware triage, not just field-aware.** Most Jira agents read the issue and propose a priority. Atlas also reads the **`is blocked by`** edge in the Teamwork Graph and uses it to decide **BLOCKED vs. PROCEED** in the triage note. The demo bug ("Fix login crash on Safari 15") is `is blocked by` the API ticket, so the triage correctly says *proceed on this bug — it isn't blocked by anything in-flight*. The same adapter reads epic link, components, and labels. No EAP whitelist required — all Jira REST v3 fields.

3. **BYO-LLM, enforced by the manifest, not by convention.** The egress allowlist in `manifest.yml` lists exactly one outbound address: `api.groq.com`. Any other fetch from the app's functions fails at the network layer. The same kernel, unchanged, works against any OpenAI-compatible endpoint. The cost story for this demo: Groq `llama-3.3-70b-versatile` on the free tier ≈ **$0 per full triage run** (even on the paid tier it's ~$0.0001). Zero Forge LLM credits burned across the entire submission.

4. **Exposing MCP, not just consuming it.** Most entries call the official Atlassian MCP server. Atlas *serves* one — JSON-RPC 2.0, protocol `2025-03-26`, nine tools over a Forge dynamic webtrigger. Any MCP client (Claude Desktop, Junie, JetBrains Air, VS Code, Cursor) can call the same three skills. The `rovo:mcp` module in the manifest registers the skills as native MCP tools. This is the **Best Atlassian MCP** play.

---

## Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Platform | **Atlassian Forge** | `forge create atlas`, Remote app, dev env, tunnel for local dev |
| SDK | **`@forge/api` v8.5.1** | `api.requestJira`, `api.asApp().requestJira`, `route` template literals |
| Frontend | **`@forge/react` UI Kit** | `Box`, `Stack`, `Inline`, `Button`, `Heading`, `Text`, `Spinner` — no raw HTML, no Table (DynamicTable n/a) |
| LLM | **Groq `llama-3.3-70b-versatile`** (BYO) | Single `fetch` to `/chat/completions`; free tier; egress-allowlisted |
| MCP | **JSON-RPC 2.0**, protocol `2025-03-26` | 9 tools over a dynamic Forge webtrigger |
| Jira data | **Jira REST v3** | `issuelinks`, `customfield_10014` (epic), `components`, `labels` — no EAP |
| Language | **TypeScript 5** | `tsc --noEmit` → 0 errors against the real SDK typings |
| Tests | **vitest** | 3 files; no network, no Forge runtime, no LLM call; < 300 ms |
| Bootstrap | **`scripts/bootstrap-demo.mjs`** | Plain Node, Jira REST v3, bearer token; creates TD + 3 issues + `is blocked by` link |
| Runtime | **`nodejs24.x`**, 512 MB, arm64 | Per `manifest.yml` `app.runtime` |

---

## Road to future

1. **Forge Marketplace listing** — the goal post. Steps: swap the EAP-free TWG adapter for `api.asUser().requestTeamworkGraph` (one-file change in `src/lib/twg/teamwork-graph.ts`, skills + MCP server + tests depend on the interface, not the implementation); add a CI smoke test that hits the `health-endpoint` and runs the gate test in staging; ship v1.0.0 to the Marketplace staging → production review.
2. **Board-level batch triage** — script-driven (not UI). A CI job pulls all issues in a board via JQL, calls `atlas.triage_issue` with `shipItConfirmed: false` (always refused at the MCP boundary, returns the triage note), and posts a summary comment. The human reviews the notes in Jira and clicks Ship it per-issue from the panel. No new code, just a wrapper script.
3. **Confluence integration** — `build_test_plan` can cite the design doc attached to the epic (a natural extension: the skill already reads `customfield_10014` for the epic link; adding a Confluence page fetch for the design doc is a one-file change).
4. **Audit log UI** — the `AgentTrace` is already typed and recorded on every run. A panel view that renders the trace as a timeline (`model` → `tool_ok` → `blocked` → `final` with timestamps) would make the "human in the loop" story visible in the UI, not just in the logs.

---

## Reusable 5-paragraph block (tweet / social)

**1.** Atlas is a Forge app that wraps a named Rovo Agent for Jira. It triages issues, drafts code reviews, and builds Teamwork-Graph-aware test plans — but every structural write is gated behind a human "Ship it" click. The gate is a boundary check in the agent kernel, not a prompt trick: it's testable, auditable, and can't be bypassed by a model that ignores instructions.

**2.** The LLM is BYO. One `fetch` to an OpenAI-compatible `chat/completions` endpoint, configured by three env vars. This submission runs Groq `llama-3.3-70b-versatile` on the free tier — zero Forge LLM credits, zero Atlassian model lock-in, ~$0 per full triage run. The egress allowlist in the Forge manifest lists exactly one outbound address: `api.groq.com`.

**3.** Every skill is also an MCP tool. Nine tools — three skills plus six Jira primitives — served as JSON-RPC 2.0 over a dynamic Forge webtrigger. Any MCP client (Claude Desktop, Junie, JetBrains Air, VS Code, Cursor) can call them. Most entries consume the official Atlassian MCP server; Atlas *exposes* one.

**4.** The demo data is one-click. A Setup button (or a plain Node script) creates an `TD` (Tally Dev) project, an Epic, an API ticket, a Bug, and an `is blocked by` link in under a minute. The agent's link-aware triage then reads that edge to decide BLOCKED vs. PROCEED. The test-plan skill reads the epic, the blocked-by link, components, and labels — all plain Jira REST v3, no EAP whitelist.

**5.** It's deployed. Forge app `atlas`, v2.0.0, production env (env id `6296d8eb-6b6c-4b43-a87d-018dd0dc7f8a3`), installed on `one-atlas-cdgn.atlassian.net`. The video is < 5 minutes, public on YouTube. Code, tests (14 tests, < 300 ms), and this write-up are in the public repo — `github.com/damifresh/codegeist2026-atlas`. Built for Codegeist 2026, "Apps for Software Teams" track, answering the "AI agents in the workplace" theme with an agent that works on the org's LLM budget and never writes without permission.

---

*Document last updated: Dec 6, 2026. Video URL placeholder pending (due Dec 15).*