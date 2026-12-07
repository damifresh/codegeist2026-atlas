# Atlas — Codegeist 2026 Entry

A Forge app built for **Codegeist 2026 (Atlassian, $120K+ pool)**. Atlas is
a named agent that plugs into Rovo and external MCP clients, reads Jira
issues + their Teamwork Graph context, and acts on them — with every write
gated on a human "Ship it" confirmation.

## What Atlas Does

Three Jira-oriented skills, each a `rovo:action` and an MCP tool, plus 5
Jira-primitive and diagnostic MCP tools:

| Skill / Tool | Read | Write | Gate |
|---|---|---|---|
| `triage_issue` | issue, history, TWG | `jira.update_issue` (priority, labels) | **YES — human ship-it** |
| `draft_code_review` | issue, code description | `jira.add_comment` (markdown) | NO (comment-only) |
| `build_test_plan` | issue + TWG context (epic, links, components) | `jira.add_comment` (Given/When/Then) | NO (comment-only) |

MCP tool surface (9 total, see `src/lib/mcp-server.ts`):

| Tool | Purpose |
|---|---|
| `atlas.triage_issue` | Skill: read issue + blocked-by links → PROCEED/BLOCKED + priority |
| `atlas.draft_code_review` | Skill: markdown code-review comment |
| `atlas.build_test_plan` | Skill: Given/When/Then test-plan comment |
| `atlas.jira_get_issue` | Read one issue snapshot (app token) |
| `atlas.jira_list_projects` | List projects visible to the app (bootstrap aid) |
| `atlas.jira_create_issue` | Create an issue in a project (bootstrap aid, gated) |
| `atlas.jira_create_project` | Create a project (bootstrap aid, requires admin scope) |
| `atlas.jira_add_comment` | Add a comment to an issue |
| `atlas.llm_echo` | Diagnostic: round-trip a string through the BYO-LLM (Groq) |

Every Jira write is gated at the agent boundary. If `shipItConfirmed` is
`false` (the default for all external MCP calls), the write is refused
in-flight and the LLM receives the REFUSED block + retry instruction. The
gate is a boundary check, not a prompt trick.

## BYO-LLM Only

Atlas makes **zero Forge LLM platform calls**. The only LLM call path is
the operator-supplied OpenAI-compatible endpoint:

```
ATLAS_LLM_BASE_URL=https://...
ATLAS_LLM_API_KEY=sk-...
ATLAS_LLM_MODEL=gpt-4o-class
```

This is a hard policy, not a default. We deliberately excluded Forge LLMs.

## Stack

- `@forge/api` **v8.5.1** (real SDK surface: `api.requestJira` + `route` + `api.asApp()`)
- TypeScript 5, `forge.config.js` + `.forge/*.cts` manifests
- vitest (14 tests, < 300 ms)
- JSON-RPC 2.0 MCP server (protocol version `2025-03-26`)

No Forge LLM. No external service (BYO LLM key is the only secret).

## Quick Start

```bash
npm install
npx tsc --noEmit            # 0 errors
npx vitest run              # 14 tests, < 300 ms

# Deploy (requires a Forge Developer Space; CLI runs non-interactively for agents):
#   forge login              # (you do this on your terminal)
#   forge create atlas --preset=rovo-agent-skill -y
#   forge tunnel             # (you do this; agent orchestrates over MCP/webhook)
#   forge install local
```

## Repo Layout

```
codegeist2026/
├── .forge/
│   ├── local.config.cts          # local app manifest (issue panel + dialog)
│   └── remote.config.cts         # remote app manifest (webhooks + MCP + assets)
├── src/
│   ├── index.ts                  # Forge entrypoint (routes, webTrigger)
│   └── lib/
│       ├── agent-loop.ts         # kernel: BYO-LLM, tool loop, ship-it gate, AgentTrace
│       ├── jira-access.ts        # real @forge/api v8.5.1: api.requestJira + asApp()
│       ├── mcp-server.ts         # JSON-RPC 2.0: 9 tools (3 skills + 6 Jira/diagnostic)
│       ├── types.ts              # shared types
│       ├── schemas.ts            # JSON Schemas for each skill output
│       └── skills/
│           ├── triage-issue.ts       # rovo:action + MCP (gated update_issue)
│           ├── draft-code-review.ts  # rovo:action + MCP (comment-only)
│           └── build-test-plan.ts    # rovo:action + MCP (comment-only, consumes TWG)
│       └── twg/
│           └── teamwork-graph.ts  # EAP-free TWG adapter (Jira REST v3, issuelinks, customfield_10014)
├── src/tests/
│   ├── gate.test.ts              # proves ship-it gate blocks / allows correctly
│   ├── mcp.test.ts               # MCP wire-format round-trip, protocol version, tool list
│   └── test-plan.test.ts         # TWG consumed; comment-only (no update_issue)
├── docs/
│   ├── devpost-explanation.md    # 2-page submission deliverable (draft)
│   └── day1-progress-log.md      # day-by-day status, decisions needed
├── forge.config.js
├── tsconfig.json
├── vitest.config.ts
└── package.json
```

## The Ship-It Gate (How It Works)

In `agent-loop.ts`:

```ts
const tc = parsed.toolCall;
if (tc.name === "jira.update_issue" && !ctx.shipItConfirmed) {
  trace.push({ kind: "blocked", model: content,
               parsed: { tool: tc.name, args: tc.args, reasoning: "(blocked)" } });
  results.push({
    tool: tc.name,
    observation:
      "BLOCKED: 'jira.update_issue' requires human confirmation (shipIt=true). "
      + "Request the user to click 'Ship it' in the Rovo/Forge UI to approve "
      + "this change, then retry.",
  });
  continue;   // the LLM sees the REFUSED block and can retry
}
```

`gate.test.ts` proves both paths:
- `shipItConfirmed: false` → block fires, **no** Jira boundary call, trace has `blocked`, summary still produced
- `shipItConfirmed: true` → write reaches the Jira boundary with correct fields

## The TWG Adapter

EAP-free. Uses Jira REST v3 `issuelinks`, `customfield_10014` (epic link),
`project`, `components`, `labels` — everything available on any
Forge-enabled Jira site without EAP whitelist.

```ts
type TwgAdapter = {
  getContext: (issueKey: string) => Promise<TwgContext>;
};
```

When the judge's tenant is EAP-pooled, swap in:

```ts
api.asUser().requestTeamworkGraph(query, variables)
```

...in one file (`src/lib/twg/teamwork-graph.ts`). The skill, MCP server,
and tests all depend on the interface, not the implementation.

## MCP Server

Wire: JSON-RPC 2.0 (protocol version `2025-03-26`).
Tools exposed (9 total — 3 skills + 5 `atlas.jira_*` primitives + `atlas.llm_echo`):

| Name | Description |
|---|---|
| `atlas.triage_issue` | Triage a Jira issue (gated write) |
| `atlas.draft_code_review` | Append a code-review comment (comment-only) |
| `atlas.build_test_plan` | Build a Given/When/Then plan from TWG context (comment-only) |
| `atlas.jira_get_issue` | Fetch a snapshot (key, summary, status, priority, labels, assignee) |
| `atlas.jira_list_projects` | List projects visible to the app token (bootstrap aid) |
| `atlas.jira_create_issue` | Create an issue in a project (bootstrap aid) |
| `atlas.jira_create_project` | Create a project (bootstrap aid) |
| `atlas.jira_add_comment` | Append a markdown comment to an issue |
| `atlas.llm_echo` | One-shot BYO-LLM round-trip (wire-path diagnostic, no Jira) |

All `atlas.*` tools are hardcoded to `shipItConfirmed: false` at the MCP
boundary. A client that wants a write must use the Forge Rovo path (where
the UI surfaces the "Ship it" button).

## Testing

```bash
npx tsc --noEmit   # 0 errors (catches any drift from the real @forge/api surface)
npx vitest run     # 14 tests, < 300 ms, no network, no Forge runtime
```

The test suite uses a `tsconfig.json` `paths` stub for `@forge/apis`
(the legacy multi-package import surface) so the tests run without a
Forge runtime. The **real** code imports from `@forge/api` (singular, the
v8.5.1 package), which `tsc --noEmit` checks against the actual SDK
typings. This is important: the stub masks the fake import, but `tsc`
still enforces the real package's type surface.

## Status (Dec 7, 2026)

| Deliverable | Status |
|---|---|
| Agent kernel | ✅ |
| Jira access (real @forge/api v8.5.1) | ✅ |
| 3 skills | ✅ |
| TWG adapter (EAP-free) | ✅ |
| MCP server (9 tools) | ✅ |
| Test suite (14 tests) | ✅ |
| `tsc --noEmit` | ✅ 0 errors |
| DevPost written explanation | ✅ |
| Day 1 progress log | ✅ |
| Forge app deployed (production, v2.0.0) | ✅ env `6296d8eb-…`, site `one-atlas-cdgn.atlassian.net` |
| Demo video | ✅ (public YouTube, < 5 min) |
| Distribution | ✅ "Sharing with anyone", Jira |
| Public repo + policy | ✅ `#privacy` anchor |

See `docs/day1-progress-log.md` and `docs/progress-2026-12-06-session2.md` for the full log and decision list.

## License

Private. Submitted to Codegeist 2026.

## Privacy

This is a Forge app installed into **your own** Jira site. The only data
it touches is the Jira data *you explicitly let it touch* (issue keys,
comments, issue fields in projects where the installing org authorizes
`jira:read` and `jira:write`). Specifically:

- **No personal data collection.** The app does not log in, track, or
  collect user profiles, email addresses, or telemetry.
- **No external calls except the BYO-LLM endpoint** the operator configures
  via `ATLAS_LLM_BASE_URL` / `ATLAS_LLM_API_KEY` / `ATLAS_LLM_MODEL`. That
  endpoint receives *only* the prompt string and tool-call JSON for the
  issue(s) the operator's own Jira session has permission to read. See the
  app's `manifest.yml` for the exact scopes and egress allowlist.
- **No third-party SDKs or analytics.** `@forge/api` is the only external
  dependency beyond Node's standard library and the app's own source.
- **Deletion:** there is no per-user stored data, so there is nothing to
  delete. The app's only state is the Jira content it was asked to read or
  write, which belongs to the installing org.
- **Contact:** for any privacy or security concern, email
  `damilola.emmanuel@gmail.com`.

This is a hackathon entry (Codegeist 2026). It is not intended for
production use at scale. Use at your own discretion, on a site you control.