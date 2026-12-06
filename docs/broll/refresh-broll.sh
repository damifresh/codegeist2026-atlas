#!/usr/bin/env bash
#
# refresh-broll.sh — re-capture Atlas MCP B-roll assets against the live
# webtrigger endpoints. Called by the main session AFTER
# scripts/bootstrap-demo.mjs has created project ATLS + epic + API ticket +
# Bug ticket (linked with "is blocked by").
#
# Usage:
#   bash docs/broll/refresh-broll.sh <epicKey> <apiKey> <bugKey>
#   e.g.  bash docs/broll/refresh-broll.sh ATLS-1 ATLS-2 ATLS-3
#
# The exact keys depend on the project issue counter — do not hardcode.
# Discover them from the bootstrap output or from the Jira project view.
#
# Environment overrides (optional, only for key discovery helpers):
#   ATLS_EPIC_KEY, ATLS_API_KEY, ATLS_BUG_KEY
#
set -u

# --- Resolve repo root (script lives in docs/broll/) -------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ROLL_DIR="${REPO_ROOT}/docs/broll"

MCP_URL="https://a392ebb2-572f-4a47-a7d6-05d5c2b52aab.webtrigger.atlassian.app/public/GK-qPE5zaokEgXc0SzOPZz7IVq8"
CONFIRM_URL="https://a392ebb2-572f-4a47-a7d6-05d5c2b52aab.webtrigger.atlassian.app/public/x0raBsHdei3e7EfQ8z0AgaYln5o"

# --- Argument handling --------------------------------------------------------
EPIC_KEY="${1:-${ATLS_EPIC_KEY:-}}"
API_KEY="${2:-${ATLS_API_KEY:-}}"
BUG_KEY="${3:-${ATLS_BUG_KEY:-}}"

if [ -z "$EPIC_KEY" ] || [ -z "$API_KEY" ] || [ -z "$BUG_KEY" ]; then
  cat >&2 <<EOF
Usage: $(basename "$0") <epicKey> <apiKey> <bugKey>

  e.g.: $(basename "$0") ATLS-1 ATLS-2 ATLS-3

Discover the exact keys from the output of:
  node scripts/bootstrap-demo.mjs
(lines "Epic: <KEY>", "API: <KEY>", "Bug: <KEY>")

Or read them off:  https://one-atlas-cdgn.atlassian.net/projects/ATLS

Keys may also be supplied via env vars ATLS_EPIC_KEY / ATLS_API_KEY / ATLS_BUG_KEY.
In most sites the counter is 1-indexed and
the bootstrap creates epic first, then API, then bug — but do not assume
without checking.
EOF
  exit 2
fi

echo "Refreshing B-roll assets in ${ROLL_DIR}"
echo "  Epic: ${EPIC_KEY}"
echo "  API:  ${API_KEY}"
echo "  Bug:  ${BUG_KEY}"
echo

# --- Capture helper -----------------------------------------------------------
# capture <output-file> <description> <curl-args...>
capture() {
  local out_file="$1"
  local desc="$2"
  shift 2
  local resp http_code
  resp="$(curl -sS --max-time 90 -w '\n%{http_code}' "$@" 2>&1)"
  http_code="${resp##*$'\n'}"
  resp="${resp%$'\n'*}"

  # Save the raw body (strip the appended status line)
  printf '%s' "$resp" > "$ROLL_DIR/$out_file"

  local ok=0
  if [ "$http_code" != "200" ]; then
    echo "  !! HTTP ${http_code}"
  elif ! node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$ROLL_DIR/$out_file" 2>/dev/null; then
    echo "  !! not valid JSON"
  else
    ok=1
  fi

  if [ "$ok" = "1" ]; then
    local size
    size="$(wc -c < "$ROLL_DIR/$out_file" | tr -d ' ')"
    printf '  OK   %-28s %s bytes\n' "$out_file" "$size"
    RESULTS+=("$out_file:OK")
  else
    printf '  FAIL %-28s\n' "$out_file"
    RESULTS+=("$out_file:FAIL")
    printf '  --- raw response (truncated) ---\n'
    printf '%s\n' "$resp" | head -c 400
    printf '\n  ---\n'
  fi
}

RESULTS=()

# --- 01: tools/list (9 tools) -------------------------------------------------
echo "→ 01 tools/list"
capture "01-tools-list.json" "MCP tools/list" \
  -X POST "$MCP_URL" \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'

# --- 02: triage_issue (BLOCKED — shipItConfirmed omitted) ----------------------
echo "→ 02 triage_issue (blocked path, ${API_KEY})"
BODY_02="$(printf '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"atlas.triage_issue","arguments":{"issueKey":"%s"}}}' "$API_KEY")"
capture "02-triage-blocked.json" "MCP triage_issue (no shipItConfirmed)" \
  -X POST "$MCP_URL" \
  -H 'Content-Type: application/json' \
  -d "$BODY_02"

# --- 03: ship-it confirm (direct webtrigger POST) ------------------------------
echo "→ 03 ship-it confirm (${API_KEY})"
BODY_03="$(printf '{"issueKey":"%s","taskId":"demo-broll-task-001"}' "$API_KEY")"
capture "03-ship-it-confirm.json" "confirm-endpoint POST" \
  -X POST "$CONFIRM_URL" \
  -H 'Content-Type: application/json' \
  -d "$BODY_03"

# --- 04: build_test_plan (against API ticket) ---------------------------------
echo "→ 04 build_test_plan (${API_KEY})"
BODY_04="$(printf '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"atlas.build_test_plan","arguments":{"issueKey":"%s"}}}' "$API_KEY")"
capture "04-build-test-plan.json" "MCP build_test_plan" \
  -X POST "$MCP_URL" \
  -H 'Content-Type: application/json' \
  -d "$BODY_04"

# --- Per-key issue existence check (non-404 verification) ----------------------
echo "→ Verifying issue keys resolve via atlas.jira_get_issue"
KEY_FAIL=0
for K in "$EPIC_KEY" "$API_KEY" "$BUG_KEY"; do
  BODY=$(printf '{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"atlas.jira_get_issue","arguments":{"issueKey":"%s"}}}' "$K")
  R="$(curl -sS --max-time 45 -X POST "$MCP_URL" -H 'Content-Type: application/json' -d "$BODY" 2>&1)"
  if printf '%s' "$R" | grep -qE "\"key\"\s*:\s*\"${K}\""; then
    printf '  OK   issue %s\n' "$K"
  elif printf '%s' "$R" | grep -qiE '"error"|404|not found|Issue does not exist'; then
    printf '  FAIL issue %s (404/error)\n' "$K"
    KEY_FAIL=1
  else
    printf '  WARN issue %s (unexpected shape: %s)\n' "$K" "$(printf '%s' "$R" | head -c 120)"
  fi
done

# --- Final report -------------------------------------------------------------
echo
echo "================ B-Roll Capture Summary ================"
printf '%-30s %-8s\n' "ASSET" "STATUS"
printf '%-30s %-8s\n' "--------------------------------" "--------"
for r in "${RESULTS[@]}"; do
  name="${r%%:*}"
  status="${r##*:}"
  printf '%-30s %-8s\n' "$name" "$status"
done
printf '%-30s %-8s\n' "issue keys" "$([ $KEY_FAIL = 1 ] && echo FAIL || echo OK)"
printf '======================================================\n'

FINAL_FAIL=0
for r in "${RESULTS[@]}"; do
  if [ "${r##*:}" = "FAIL" ]; then FINAL_FAIL=1; fi
done
[ "$KEY_FAIL" = "1" ] && FINAL_FAIL=1

if [ "$FINAL_FAIL" = "1" ]; then
  echo
  echo "✗ One or more B-roll assets FAILED. See diagnostics above."
  exit 1
fi

echo
echo "✓ All B-roll assets captured successfully into ${ROLL_DIR}"
exit 0