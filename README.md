# Codegeist 2026 (Atlassian)

## Entry Atlas
A Forge remote agent that:
1. Listens for `jira.issue_updated` events (agent-assigned issues)
2. Grounds in the **Teamwork Graph** (goals, links, decisions)
3. Runs a BYO-LLM agent loop inside Forge remote functions
4. Writes back **gated** actions (triage, code-review draft)
5. Exposes the agent as an **MCP server** (Junie, JetBrains Air)
6. Appends a **Forge Agent Log** audit row to a Jira custom field

## Layout
```
codegeist2026/
├── .forge/
│   ├── local.config.cts          # local app manifest (issue panel + dialog)
│   └── remote.config.cts         # remote app manifest (webhooks + MCP)
├── src/
│   ├── index.ts                  # Forge remote-function entrypoint
│   └── lib/
│       ├── agent-loop.ts         # self-contained agent kernel + BYO-LLM client
│       ├── jira-access.ts        # Jira v3 via @forge/apis
│       ├── mcp-server.ts         # JSON-RPC 2.0 MCP tools/list + tools/call
│       ├── types.ts              # shared types
│       └── skills/
│           ├── triage-issue.ts   # rovo:action skill (Sets priority + comment)
│           └── draft-code-review.ts  # rovo:action skill (comment-only)
├── package.json
├── tsconfig.json
├── forge.config.js               # glue that points Forge CLI at the two .cts manifests
└── .gitignore
```

## Bonuses we aim for
- **Best Agents (Rovo/Assignable)** - `rovo:agentConnector` + reusable `rovo:action`
- **Best Atlassian MCP** - agent exposed as an MCP server
- **Best Teamwork Graph** - consumes and writes TWG data
- **Best Marketplace** (stretch) - seeded listing if we have time

## Prerequisites (needed before Forge login)
1. Pre-push hook for the Atlassian Jira plugin (required for `forge tunnel`).
2. An Atlassian Free / Team Jira site with Forge enabled.
3. Forge CLI v10.x installed: `npm i -g @forge/cli@^10.0.0`
4. Set env:
   ```
   export ATLAS_LLM_BASE_URL=https://api.openai.com/v1
   export ATLAS_LLM_API_KEY=sk-...
   export ATLAS_LLM_MODEL=gpt-4o-mini
   ```
5. In the Jira admin: Add a **Text area (multi-line)** custom field
   named **`Forge Agent Log`** so the agent has a per-issue audit trail.

## Day-1 quickstart (human leads)
1. `cd workspace/codegeist2026`
2. `npm install`
3. `forge login` (OAuth in browser)
4. `forge init --remote`  # generates src/index.ts from the manifest we wrote
5. `forge tunnel`         # starts local dev; check `/health`
6. `forge create`          # spins up a new Jira site under your account
7. `forge install local`   # installs our local panel app
8. `forge install remote`  # installs our remote webhook app

## Dev workflow
```
npm run test          # vitest runs agent-loop + mcp-server unit tests
npm run lint
```

## Demo (day-10)
- New Jira site, empty project
- Paste a ticket (via `forge create`) or just create one
- Click "Atlas > Triage" in the issue panel
- Watch the agent run: comment appears with triage, then Ship-it prompts,
  then priority updates when confirmed
- Toggle to "Draft code review" - a structured markdown review is appended
- Switch to the MCP tab in JetBrains Air, connect to the Atlas MCP endpoint
  at the Forge tunnel URL, and invoke `atlas.triage_issue` from there
- Cut to <5 min, upload to YouTube (public)

## Guardrails (hard-cod)
- Every `jira.update_issue` call from the agent is **rejected at the harness
  level** unless `ctx.shipItConfirmed === true`.
- Forge Agent Log custom field is app-only: the agent appends to it, never
  deletes.
- LLM credentials live in `process.env` (set via Forge remote secrets),
  never in the repo.
- BYO-LLM only - we do **not** call Forge LLM APIs (no surprise billing,
  aligns with the "you do not need Forge LLMs to win" note in the rules).

## Open items before submission
- [ ] Wire the real Forge LLM env into the remote function
- [ ] Replace mock Forge Agent Log field creation with an Admin UI helper
- [ ] Add a "Cancel task" button so humans can abort a running agent
- [ ] Beta: 2-3 external Jira sites, 3 test tickets each
- [ ] Video + "how to install" doc (ACRA drafts)
- [ ] Marketplace listing JSON + static assets (stretch)

## Plan reference
Full plan: `CODEGEIST_2026_ENTRY_PLAN.md`
ACRA task: `task_1796510489295_2264` on `opp_1796510489290_7541`