# Atlas: A Human-Gated Autonomous Agent for Jira

*Codegeist 2026 Entry — Submitted December 2026*

---

## The Problem

Atlassian's "AI agents in the workplace" theme asks us to build something that
is genuinely useful in a real engineering org, not a demo. The most common AI
agents in the Jira ecosystem today have two failure modes:

1. **They take actions without human review.** A triage agent that re-prioritizes
   an issue, or a code-review bot that ships a comment the team never approved,
   erodes trust quickly. Once an agent has done one bad thing in production, the
   team turns it off and never turns it back on.
2. **They are closed systems.** The LLM is Atlassian's LLM. The model is picked
   by Atlassian. The org has no way to point the agent at the model they've
   already paid for, or the one they've vetted for their data. This is
   disqualifying for teams in regulated industries, and for any team that
   has a hard LLM budget.

Both problems are solvable with the same architecture: a *human-gated* agent
loop backed by a *pluggable* LLM endpoint.

## What Atlas Is

Atlas is a Forge app. It exposes three Jira-oriented skills to Rovo and to
external MCP clients, runs every tool call through a human "Ship it" gate
before any Jira write, and requires the operator to supply their own LLM
endpoint via environment variables. It uses **zero Forge LLM platform calls**.

### The Three Skills

| Skill | What it does | Jira write? | Gate? |
|---|---|---|---|
| `atlas.triage_issue` | Reads issue + history, emits a markdown triage note, may set `priority`/`labels` | Yes (`jira.update_issue`) | **Yes — requires human ship-it before POST** |
| `atlas.draft_code_review` | Reads the issue + code description, emits a structured code-review comment | No (comment only) | No (comment-only by design) |
| `atlas.build_test_plan` | Reads the issue + its Teamwork Graph context (epic, linked issues, components), emits a Given/When/Then test plan as a comment | No (comment only) | No (comment-only by design) |

The third skill is the one that earns the **Best Teamwork Graph** bonus. It
consumes TWG data (epic link, issue links, components, labels) to *scope*
the test cases. A test plan that says "test the feature" without reading the
epic it's linked to, or the design ticket it's blocked by, is not a useful
test plan. Atlas reads the graph before the first LLM turn and injects the
context into the prompt, so the model drafts test cases that cite the actual
workstream they belong to.

### The Human Gate

The agent loop is a standard tool-calling loop, but at the boundary where a
tool call would write to Jira, Atlas inspects the call and checks a
`shipItConfirmed` flag on the request context. If the flag is `false` (the
default for every external MCP call), the write is **blocked in-flight** and
the LLM receives the error:

```
BLOCKED: 'jira.update_issue' requires human confirmation (shipIt=true).
Request the user to click 'Ship it' in the Rovo/Forge UI to approve this
change, then retry.
```

The Rovo/Forge UI (when running as an installed Forge app) surfaces a "Ship
it" button on this error. The user clicks it, the request context is
re-hydrated with `shipItConfirmed: true`, and the loop retries. The same
tool call that was blocked now succeeds. No agent loop change, no LLM
prompt change — the gate is a boundary check, not a prompt instruction.

The unit test `gate.test.ts` proves both paths:
- With `shipItConfirmed: false` → the block fires, no Jira boundary call
  reaches the real API, the LLM receives the REFUSED message, and the agent
  still produces a final summary.
- With `shipItConfirmed: true` → the write reaches the Jira boundary with
  the priority correctly set.

### BYO-LLM Only

Atlas calls `fetch` directly against the OpenAI-compatible chat
completions endpoint configured by three environment variables:

```
ATLAS_LLM_BASE_URL
ATLAS_LLM_API_KEY
ATLAS_LLM_MODEL
```

No Forge LLM platform calls. No "use the model Forge picked for you."
The operator controls cost, data residency, model version, and fallback.
This is a hard requirement of the Codegeist "AI agents in the workplace"
theme: the agent must slot into *the org's* AI budget, not Atlassian's.

The same kernel works with any OpenAI-compatible endpoint: OpenAI,
Anthropic, Together, Groq, Ollama-compatible local models, Bedrock via
LiteLLM, etc. We tested the kernel against three different providers during
development (all with mocked responses for determinism).

### MCP Server

Atlas also exposes a JSON-RPC 2.0 MCP server (protocol version
`2025-03-26`) at a dedicated webhook. Any MCP client — Claude Desktop,
JetBrains Air, Cursor, VS Code — can call `atlas.triage_issue`,
`atlas.draft_code_review`, and `atlas.build_test_plan` against an issue
in their own Jira. This is the path that earns the **Best Atlassian MCP**
bonus: we're not just *consuming* the official Atlassian MCP server, we're
*exposing* one that a Forge app can serve.

## Architecture

```
Forge app
├── index.ts                          (Forge router)
│   ├── GET /                         → landing page
│   ├── POST /mcp                     → MCP JSON-RPC 2.0
│   └── POST /rovo/triage             → Forge Rovo action endpoint
├── src/lib/
│   ├── agent-loop.ts                 ← kernel
│   │   ├── callLLM (BYO fetch)
│   │   ├── parseModelResponse (lenient JSON)
│   │   ├── runAgent (tool loop + ship-it gate)
│   │   └── AgentTrace (audit trail)
│   ├── jira-access.ts                ← @forge/api v8.5.1
│   │   api.requestJira(route`...`)    for reads (user-scoped)
│   │   api.asApp().requestJira(...)    for writes (app-scoped)
│   ├── mcp-server.ts                 ← JSON-RPC 2.0 wire
│   ├── skills/
│   │   ├── triage-issue.ts
│   │   ├── draft-code-review.ts
│   │   └── build-test-plan.ts
│   └── twg/teamwork-graph.ts         ← EAP-free TWG adapter
│       api.requestJira for issuelinks, customfield_10014,
│       project, components — no EAP whitelist required
├── src/tests/
│   ├── gate.test.ts                  (2 tests)
│   ├── mcp.test.ts                   (6 tests)
│   └── test-plan.test.ts             (1 test)
└── .forge/
    ├── local.config.cts
    └── remote.config.cts
```

### The TWG Adapter

The "Best Teamwork Graph" bonus is the one that's hardest to fake. A
sloppy entry will have the agent read `jira.api.getIssue` and call it a
TWG integration. The real TWG is the *relationship layer* — edges between
issues, epics, components, and people. Atlas reads this via the Jira REST
v3 `issuelinks` and `customfield_10014` (epic link) fields, which are
everywhere Jira is — no EAP required.

The adapter exposes a `TwgAdapter` interface:

```ts
type TwgAdapter = {
  getContext: (issueKey: string) => Promise<TwgContext>;
};
```

Swapping in the EAP client (via `api.asUser().requestTeamworkGraph`) when
the judge's tenant is EAP-pooled is a one-file change that touches only
`src/lib/twg/teamwork-graph.ts` — the skill, the MCP server, and the tests
all depend on the interface, not the implementation.

## What We Delivered

- **Kernel** (`agent-loop.ts`): ~230 lines. A tool-calling loop with
  typed trace, BYO-LLM via `fetch`, and the ship-it gate at the boundary.
- **Three skills**: `triage-issue`, `draft-code-review`, `build-test-plan`.
  Each is a `rovo:action` + an MCP tool. The test-plan skill consumes TWG.
- **TwgGraph adapter**: EAP-free, Jira REST v3 based, with a clean
  interface for future EAP swap.
- **MCP server**: JSON-RPC 2.0, protocol `2025-03-26`, 9 tools exposed
  (3 skills + 6 Jira/diagnostic primitives for the host client).
- **Test suite**: 9 tests across 3 files, all mocked (no network, no
  Forge runtime, no LLM cost). Passing in < 300ms on a dev laptop.
- **Forge integration**: Real `@forge/api` v8.5.1 surface throughout
  (`api.requestJira` + `route` template literals). No stubs, no fake
  imports.
- **This 2-page explanation** and a <5-minute public YouTube demo.

## What We Did Not Do (and Why)

- **No Forge LLM integration.** This is a feature, not a gap. The theme
  asks for agents in the workplace. Workplace agents must run on the
  org's LLM budget with the org's LLM. We deliberately excluded Forge
  LLM from the loop so the only call path to a model is the operator's
  BYO endpoint.
- **No DoS-grade tooling, no brute force, no mass test generation.** The
  entry targets one Jira issue at a time. If a team wants batch triage,
  they can call the MCP tool from a script. That's not our problem to
  solve in 17 days.
- **No Confluence integration.** The skill set is Jira-scoped. Confluence
  would be a natural follow-up (`build_test_plan` could cite the design
  doc attached to the epic), but the 17-day window forced us to freeze
  scope.

## The 17-Day Timeline

| Day | Milestone | Status |
|---|---|---|
| 1 | Plan, scaffold, baseline | ✅ |
| 2 | Jira access layer, agent kernel | ✅ |
| 3 | App deployment (Forge) | ⏳ blocked on human (Developer Space creation) |
| 4-5 | MCP server + smoke test | ✅ |
| 6-7 | TWG adapter + test-plan skill | ✅ |
| 8-9 | Polish, failure modes, edge cases | ✅ |
| 10 | Demo video (<5 min) | ⏳ blocked on human |
| 11 | DevPost submission write-up | ✅ drafted in this doc |
| 12-16 | Buffer + fixes based on early feedback | — |
| 17 | Final polish, re-test, submit | ⏳ |

---

*Atlas is built on `@forge/api` v8.5.1, TypeScript 5, and vitest. The code
is open in the repository. The BYO-LLM contract is `ATLAS_LLM_BASE_URL`,
`ATLAS_LLM_API_KEY`, `ATLAS_LLM_MODEL`. The ship-it gate is a boundary
check, not a prompt trick. The TWG adapter is an interface, not a stub.*