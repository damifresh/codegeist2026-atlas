# B-Roll Capture Plan — Codegeist 2026 (Atlas)

Runbook for the main session. Execute the moment `scripts/bootstrap-demo.mjs`
has produced project ATLS + Epic + Standard API ticket + Bug ticket (with an
`is blocked by` link Bug → API).

**All captures are read-only / comment-only MCP calls. No Jira writes occur.**

---

## Endpoints

| Purpose                        | URL                                                                                                     |
|--------------------------------|---------------------------------------------------------------------------------------------------------|
| MCP endpoint (JSON-RPC)        | `https://a392ebb2-572f-4a47-a7d6-05d5c2b52aab.webtrigger.atlassian.app/public/GK-qPE5zaokEgXc0SzOPZz7IVq8` |
| Confirm endpoint (Ship-it)     | `https://a392ebb2-572f-4a47-a7d6-05d5c2b52aab.webtrigger.atlassian.app/public/x0raBsHdei3e7EfQ8z0AgaYln5o` |

HTTP method for both: `POST`, header `Content-Type: application/json`.
No Bearer token required (public webtriggers, unauthenticated).

---

## Step 0 — Discover the 3 issue keys

The exact numeric keys depend on the project issue counter; **do not assume**
they are `ATLS-1/2/3`. Two ways to discover them:

**Option A (preferred):** read the bootstrap output lines
`Epic: <KEY>  API: <KEY>  Bug: <KEY>` printed by `bootstrap-demo.mjs`.

**Option B:** discovery via the MCP endpoint itself is **not** possible with
the app token (no JQL/search tool is exposed). Manually open
`https://one-atlas-cdgn.atlassian.net/projects/ATLS` and read the keys:

- **Epic** — summary `ATLS epic: Implement Customer Portal CSV export`
- **API** — summary `Add CSV export API endpoint (/api/export.csv)`
- **Bug** — summary `Fix login page crash on Safari 15 (CVE-2026-1234)`

Export them once discovered (used by the refresh script):

```bash
export ATLS_EPIC_KEY="<epic key>"   # e.g. ATLS-1
export ATLS_API_KEY="<api key>"     # e.g. ATLS-2
export ATLS_BUG_KEY="<bug key>"     # e.g. ATLS-3
```

Set placeholder variables used in the commands below:

```bash
MCP=https://a392ebb2-572f-4a47-a7d6-05d5c2b52aab.webtrigger.atlassian.app/public/GK-qPE5zaokEgXc0SzOPZz7IVq8
CONFIRM=https://a392ebb2-572f-4a47-a7d6-05d5c2b52aab.webtrigger.atlassian.app/public/x0raBsHdei3e7EfQ8z0AgaYln5o
```

---

## Assets to capture

After bootstrap, the script writes four files whose numbers match their capture order:

| Capture order       | Tool / endpoint                 | Output file                  |
|---------------------|---------------------------------|------------------------------|
| 01 — tools/list     | MCP `tools/list`                 | `01-tools-list.json`         |
| 02 — triage blocked | MCP `atlas.triage_issue`         | `02-triage-blocked.json`     |
| 03 — ship-it confirm| confirm webtrigger POST          | `03-ship-it-confirm.json`    |
| 04 — build test plan| MCP `atlas.build_test_plan`      | `04-build-test-plan.json`    |

### Asset 01 — `01-tools-list.json`

Snapshot of all **9** MCP tools via `tools/list`.

```bash
curl -s -X POST "$MCP" \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  -o docs/broll/01-tools-list.json
```

**Expected shape** (9 tools, in this order):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "tools": [
      { "name": "atlas.triage_issue",      "inputSchema": { "...": "..." } },
      { "name": "atlas.draft_code_review", "inputSchema": { "...": "..." } },
      { "name": "atlas.build_test_plan",   "inputSchema": { "...": "..." } },
      { "name": "atlas.jira_get_issue",    "inputSchema": { "...": "..." } },
      { "name": "atlas.jira_list_projects","inputSchema": { "...": "..." } },
      { "name": "atlas.jira_create_issue", "inputSchema": { "...": "..." } },
      { "name": "atlas.jira_create_project","inputSchema": { "...": "..." } },
      { "name": "atlas.jira_add_comment",  "inputSchema": { "...": "..." } },
      { "name": "atlas.llm_echo",          "inputSchema": { "...": "..." } }
    ]
  }
}
```

---

### Asset 02 — `02-triage-blocked.json`

`atlas.triage_issue` against the **API ticket**, **WITHOUT** `shipItConfirmed`
(defaults to `false`). The agent-loop guard in `src/lib/agent-loop.ts` refuses
the `jira.update_issue` call it would make (Ship-it gate not open) and the
model is instructed to summarize what it would have written instead.

Tool name (verified in `src/lib/mcp-server.ts`): **`atlas.triage_issue`**
Args: `issueKey` (required), `shipItConfirmed` (optional, boolean, default
`false`). Omit `shipItConfirmed` to exercise the blocked path.

```bash
curl -s -X POST "$MCP" \
  -H 'Content-Type: application/json' \
  -d '{
    "jsonrpc":"2.0",
    "id":2,
    "method":"tools/call",
    "params":{
      "name":"atlas.triage_issue",
      "arguments":{"issueKey":"'"$ATLS_API_KEY"'"}
    }
  }' \
  -o docs/broll/02-triage-blocked.json
```

**Expected shape:**

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "... summary describing the proposed priority/summary change and that update_issue was REFUSED / blocked pending Ship-it ..."
      }
    ]
  }
}
```

Verification: `result.content[0].text` must contain a triage narrative and
must NOT indicate a successful `update_issue` write. A JSON-RPC `error`
object at the top level also counts as PASS (means the call reached the
server but failed gracefully).

---

### Asset 03 — `03-ship-it-confirm.json` (NEW — no prior file)

The "Ship-it confirm" flow is a direct POST to the **confirm-endpoint
webtrigger**, not a JSON-RPC MCP call. Handler is
`atlasConfirm → rovo-agent.handleConfirm` (referenced from
`manifest.yml` key `confirm-endpoint`).

**Payload shape** (parsed from `handleConfirm` in `src/rovo-agent.ts`):

```json
{ "issueKey": "<issue key>", "taskId": "<optional task id>" }
```

**Response shape:**

```json
{ "ok": true, "issueKey": "<issue key>", "taskId": "<task id or null>" }
```

```bash
curl -s -X POST "$CONFIRM" \
  -H 'Content-Type: application/json' \
  -d '{
    "issueKey":"'"$ATLS_API_KEY"'",
    "taskId":"demo-broll-task-001"
  }' \
  -o docs/broll/03-ship-it-confirm.json
```

Verification: top-level `"ok":true` and `issueKey` echoes back the API key.
This call has **no side effect on Jira** — `handleConfirm` only logs and
returns. It is a B-roll of the gate-unlock interaction.

---

### Asset 04 — `04-build-test-plan.json`

`atlas.build_test_plan` against the **API ticket**. This is the skill that
consumes the Teamwork Graph: the implementation (`src/lib/skills/build-test-plan.ts`)
pre-grounds the LLM with TWG context (epic link, the inbound
`is blocked by` link from the Bug ticket, components) before drafting the
Given/When/Then test plan as a **comment** on the issue.

Tool name (verified in `src/lib/mcp-server.ts`): **`atlas.build_test_plan`**
Arg: `issueKey` (required string).

```bash
curl -s -X POST "$MCP" \
  -H 'Content-Type: application/json' \
  -d '{
    "jsonrpc":"2.0",
    "id":4,
    "method":"tools/call",
    "params":{
      "name":"atlas.build_test_plan",
      "arguments":{"issueKey":"'"$ATLS_API_KEY"'"}
    }
  }' \
  -o docs/broll/04-build-test-plan.json
```

**Expected shape:**

```json
{
  "jsonrpc": "2.0",
  "id": 4,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "... 2-sentence final summary confirming a comment was added to <API key> ..."
      }
    ]
  }
}
```

Verification: `result.content[0].text` must reference the API issue key and
indicate a comment was appended. The full markdown test plan itself will be
visible in Jira issue comments, not in the MCP response. A JSON-RPC `error`
object at the top level also counts as PASS.

---

## Verification checklist (run after every capture)

After each capture, confirm the file is valid JSON and non-empty:

```bash
for f in docs/broll/01-tools-list.json \
         docs/broll/02-triage-blocked.json \
         docs/broll/03-ship-it-confirm.json \
         docs/broll/04-build-test-plan.json; do
  if [ -s "$f" ] && node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$f" 2>/dev/null; then
    echo "OK   $f  ($(wc -c < "$f") bytes)"
  else
    echo "FAIL $f"
  fi
done
```

Then confirm the **4 issue keys** all resolve (non-404) through the live
MCP endpoint (this is the real check the runbook needs, since the bootstrap
script's REST writes happen in the user's browser session, not via MCP):

```bash
for K in "$ATLS_EPIC_KEY" "$ATLS_API_KEY" "$ATLS_BUG_KEY"; do
  BODY=$(curl -s -X POST "$MCP" -H 'Content-Type: application/json' \
    -d "{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"tools/call\",\"params\":{\"name\":\"atlas.jira_get_issue\",\"arguments\":{\"issueKey\":\"$K\"}}}")
  if echo "$BODY" | grep -qE '"key"\s*:\s*"'"$K"'"'; then
    echo "OK   $K"
  elif echo "$BODY" | grep -qE 'error|404|not found'; then
    echo "FAIL $K (404/error)"
  else
    echo "WARN $K (unexpected shape): $(echo "$BODY" | head -c 200)"
  fi
done
```

Both checks must produce only `OK` lines.

---

## Quick reference — running it all

From the repo root (`/Users/apple/Desktop/forge 4/workspace/codegeist2026`):

```bash
# supply keys discovered in Step 0
bash docs/broll/refresh-broll.sh "$ATLS_EPIC_KEY" "$ATLS_API_KEY" "$ATLS_BUG_KEY"
```

The script re-captures all four assets in sequence, prints an OK/FAIL table,
and exits non-zero if any asset fails.