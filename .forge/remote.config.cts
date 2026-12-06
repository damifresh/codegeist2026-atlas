const manifest = `id: atlassian.forge.atlas-remote
kind: remote
name: Atlas Remote
summary: Forge Remote Agent (Atlas) - agent runtime + MCP server.
description: |
  Atlas is a Codegeist 2026 Forge Remote Agent. It listens for
  "agent assigned" events on Jira issues, grounds itself in the
  Teamwork Graph, runs a BYO-LLM agent loop, and writes back gated
  actions (triage, code-review draft). Every write is gated on a
  human "Ship it" confirmation. Exposed as an MCP server for
  external IDEs and as reusable rovo:action modules.

modules:
  - key: atlas.issue-listener
    type: webhook
    metadata:
      displayName:
        default: "Atlas issue listener"
        description:
          default: "Reacts to jira.issue_updated when Atlas is assigned."
    target: https://YOUR_FUNCTION_HOST/functions/atlas_issue_listener
    triggerConfiguration:
      event: jira.issue_updated
    capabilities:
      scopes:
        - jira:read
        - jira:write

  - key: atlas.mcp-server
    type: webhook
    metadata:
      displayName:
        default: "Atlas MCP server"
        description:
          default: "Exposes triage-issue and draft-code-review as MCP tools."
    target: https://YOUR_FUNCTION_HOST/functions/atlas_mcp
    triggerConfiguration:
      event: mcp.request
    capabilities:
      scopes:
        - jira:read
        - jira:write

  - key: atlas.confirmation-listener
    type: webhook
    metadata:
      displayName:
        default: "Atlas Ship-it confirmation listener"
        description:
          default: "Reacts to jira.confirmed_event when user clicks Ship it."
    target: https://YOUR_FUNCTION_HOST/functions/atlas_confirmation
    triggerConfiguration:
      event: jira.confirmed_event
    capabilities:
      scopes:
        - jira:read
        - jira:write
`;
export default manifest;