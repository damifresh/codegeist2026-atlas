id: atlassian.forge.local-atlas
kind: local
name: Atlas
summary: Atlas Jira issue panel — shows agent findings and the "Ship it" gate.
description: |
  Companion *local* app for the Atlas remote agent. Provides:
  - An issue panel widget that displays the agent's proposed actions
  - A "Ship it" confirmation button that, when clicked, releases the
    write-gate so the remote agent can apply the proposed actions
  - A "forge-agent-log" panel that appends a human-readable audit row
    for each gated write

manifestVersion: 1.0.0

modules:
  - key: atlas.issue-panel
    type: ui
    metadata:
      displayName:
        default: "Atlas Agent Panel"
        description:
          default: "Shows the Atlas agent's proposed actions and Ship-it gate."
    target: https://your-function-forge-atlassian-com/functions/atlas-issue-panel-ui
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

  # Placeholder for a dialog (confirmation modal)
  - key: atlas.confirm-dialog
    type: ui
    metadata:
      displayName:
        default: "Atlas Ship-it confirmation"
        description:
          default: "Confirms a specific proposed action before release."
    target: https://your-function-forge-atlassian-com/functions/atlas-confirm-dialog-ui
    capabilities:
      scopes:
        - jira:read
        - jira:write
    configuration:
      placements:
        - key: atlas.confirm-dialog-jira
          type: jira.issue-dialog

# forge-agent-log is a Jira custom field ("Forge Agent Log") that the
# remote agent appends to. Creation requires admin rights:
#   1. Log in to Jira as admin.
#   2. Project settings > Custom fields > Add field > Text area (multi-line)
#   3. Name: "Forge Agent Log"
#   4. Add the field to the Default screen
# Reference it from code via jiraApi('rest', '/rest/api/3/field/...')