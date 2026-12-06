const manifest = `id: atlassian.forge.atlas-local
kind: local
name: Atlas
summary: Atlas Jira issue panel - agent findings and Ship-it gate.
description: |
  Companion local app for the Atlas remote agent. Provides:
  - An issue panel widget that displays the agent's proposed actions
  - A "Ship it" confirmation button that releases the write-gate
  - A "Forge Agent Log" audit row for each gated write

modules:
  - key: atlas.issue-panel
    type: ui
    metadata:
      displayName:
        default: "Atlas Agent Panel"
        description:
          default: "Shows the Atlas agent's proposed actions and Ship-it gate."
    target: https://YOUR_FUNCTION_HOST/functions/atlas_issue_panel_ui
    capabilities:
      scopes:
        - jira:read
        - jira:write
        - rovo:agent
        - rovo:agentconnector
        - rovo:skill
        - rovo:action
    configuration:
      placements:
        - key: atlas.issue-panel-jira
          type: jira.issue-details

  - key: atlas.confirm-dialog
    type: ui
    metadata:
      displayName:
        default: "Atlas Ship-it confirmation"
        description:
          default: "Confirms a specific proposed action before release."
    target: https://YOUR_FUNCTION_HOST/functions/atlas_confirm_dialog_ui
    capabilities:
      scopes:
        - jira:read
        - jira:write
    configuration:
      placements:
        - key: atlas.confirm-dialog-jira
          type: jira.issue-dialog
`;
export default manifest;