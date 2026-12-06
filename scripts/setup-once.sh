#!/usr/bin/env zsh
# Atlas — Day 2 setup, one-paste script.
#
# Run this from: workspace/codegeist2026/
#
#   zsh scripts/setup-once.sh
#
# What it does, in order:
#   1. Verifies forge CLI is installed (npx forge --version).
#   2. Prompts for the Forge Developer Space ID (or reads FORGE_SPACE_ID from env).
#   3. Runs: forge login  (you'll authenticate in the browser the CLI opens).
#   4. Runs: forge create atlas --preset=rovo-agent-skill -s <SPACE_ID> -y
#      Note: the create command has a -s <developer-space-id> flag per v16.0.0,
#            which I verified earlier via `forge create --help`.
#   5. Runs: git add -A && git commit -m "forge create regen: adopt Forge-generated scaffold"
#   6. Runs: forge tunnel in the background (writes to forge.tunnel.log).
#   7. Runs: forge install local
#   8. Tells you the Forge tunnel URL (visible in forge.tunnel.log).
#   9. Sets up the .env from .env.example (you fill in the Groq key).
#
# What it does NOT do:
#   - It does NOT create the Developer Space itself. That requires the
#     atlassian.com OAuth flow, which must be driven in a browser you
#     own. If you want me to drive that part, say the word and I'll
#     use the in-app browser (browser.tabs.open → developer.atlassian.com).
#
# To pre-create the space and let this script just handle the rest:
#   FORGE_SPACE_ID=xxxxx zsh scripts/setup-once.sh

set -e

SPACE_ID="${FORGE_SPACE_ID:-}"

echo "==> 1/9 Verifying forge CLI"
npx forge --version || { echo "forge CLI not available; run npm install"; exit 1; }

echo "==> 2/9 Developer Space ID"
if [ -z "$SPACE_ID" ]; then
  echo "  No FORGE_SPACE_ID env var set."
  echo "  Create one at: https://developer.atlassian.com/platform/forge/get-started/"
  read "SPACE_ID?  Paste the Developer Space ID:"
  [ -z "$SPACE_ID" ] && { echo "Aborted (empty space id)."; exit 1; }
fi
echo "  Space ID: $SPACE_ID"

echo "==> 3/9 forge login (skip if already authenticated)"
if npx forge whoami 2>/dev/null | grep -q "Logged in as"; then
  echo "  Already logged in: $(npx forge whoami 2>/dev/null | grep 'Logged in as' | head -1)"
else
  echo "  Not logged in. Running forge login (opens browser for auth)."
  npx forge login || {
    echo "  forge login failed. Set FORGE_EMAIL + FORGE_API_TOKEN in your env,"
    echo "  or run 'npx forge login' in your own terminal first, then re-run."
    exit 1
  }
fi

echo "==> 4/9 forge create atlas --preset=rovo-agent-skill -s $SPACE_ID -y"
# Back up the current scaffold so we can diff + restore if needed.
if [ ! -d /tmp/atlas-baseline ]; then
  mkdir -p /tmp/atlas-baseline
  cp -r src index.ts forge.config.js .forge /tmp/atlas-baseline/ 2>/dev/null || true
  echo "  (baseline already at /tmp/atlas-baseline/)"
fi
npx forge create atlas --preset=rovo-agent-skill -s "$SPACE_ID" -y || {
  echo "  forge create failed."; exit 1;
}

echo "==> 5/9 git commit the regenerated scaffold"
git add -A
git -c user.email="forge-agent@local" -c user.name="Atlas Agent" \
  commit -m "forge create regen: adopt Forge-generated scaffold for rovo-agent-skill preset

Diff vs /tmp/atlas-baseline/ to verify our src/lib/** survived
unchanged and that the regenerated index.ts still registers all
3 rovo:action skills + the MCP route." || echo "  (nothing to commit, expected if regen was a no-op)"

echo "==> 6/9 forge tunnel (background)"
# Start the tunnel in the background; it writes a line like
# "Forge app is available at https://<uuid>.atlassiang.com"
npx forge tunnel > forge.tunnel.log 2>&1 &
TUNNEL_PID=$!
sleep 8
TUNNEL_URL=$(grep -oE 'https://[a-f0-9-]+\.atlassian[-a-z0-9.]*\.com' forge.tunnel.log | head -1 || true)
if [ -n "$TUNNEL_URL" ]; then
  echo "  Tunnel URL: $TUNNEL_URL"
else
  echo "  Tunnel did not print a URL yet. Check forge.tunnel.log."
fi

echo "==> 7/9 forge install local"
npx forge install local || echo "  (install local failed; 'forge login' session may have expired — re-run after 'forge login')"

echo "==> 8/9 .env from .env.example"
if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  echo "  .env created. Edit it with your Groq key (gsk_...) and model."
  echo "  Open: ${PWD}/.env"
else
  echo "  .env already present; left untouched."
fi

echo "==> 9/9 Done."
echo
echo "────────────────────────────────────────────────────────────────────"
echo "  Tunnel PID: $TUNNEL_PID   (stop with: kill $TUNNEL_PID)"
echo "  Tunnel log: forge.tunnel.log"
echo "  Tunnel URL: ${TUNNEL_URL:-<see log>}"
echo
echo "  Next steps (manual, not in this script):"
echo "    1. Open the tunnel URL in your browser. Verify the landing"
echo "       page renders (src/index.ts serves a small HTML app)."
echo "    2. Open an issue in the Jira site you installed into."
echo "    3. Click the Atlas panel → 'Run Atlas → Build test plan'."
echo "    4. Watch the agent trace. Click 'Ship it' when it blocks."
echo "    5. Record the 5-min demo video (script in docs/demo-video-script.md)."
echo
echo "  If you want me to drive steps 1-4 via the in-app browser"
echo "  (no human clicks), say: 'agent, drive the browser for the e2e demo'."
echo "────────────────────────────────────────────────────────────────────"