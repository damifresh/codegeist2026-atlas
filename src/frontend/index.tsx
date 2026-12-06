// Atlas — Jira Issue Panel frontend
//
// Renders in the right-hand side of a Jira issue view.
// Shows:  issue key, summary, status, priority, epic link
//         + three Atlas skill buttons
//
// Each skill button POSTs to the MCP webtrigger directly (no Rovo round-trip).
// The "Ship it" gate is a Button that toggles the `shipItConfirmed` flag
// before invoking `atlas-triage` (the only skill that does a Jira write).
// Without the gate unblocked, the server blocks the write and returns the
// "BLOCKED: jira.update_issue requires human confirmation" message.
//
// IMPORTANT: Only @forge/react components are used (per Forge UI Kit rules).
// No raw HTML, no <div>, etc.

import React, { useEffect, useState, useCallback } from "react";
import ForgeReconciler, {
  Text,
  Stack,
  Inline,
  Spinner,
  Button,
  Box,
  Heading,
} from "@forge/react";
import { invoke, requestJira } from "@forge/bridge";

// ---------------------------------------------------------------------------
// MCP webtrigger URL
//
// The resolver injects the dynamic MCP URL via invoke('atlasData').
// As a dev fallback (for direct browser testing without the panel context),
// we also keep the known development-environment URL here.
// In production this fallback should be removed — the resolver is the source
// of truth for the URL since it depends on the app's installation context.
// ---------------------------------------------------------------------------
const MCP_URL_FALLBACK =
  "https://a392ebb2-572f-4a47-a7d6-05d5c2b52aab.webtrigger.atlassian.app/public/GK-qPE5zaokEgXc0SzOPZz7IVq8";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type IssueInfo = {
  key: string;
  summary: string;
  status: string;
  priority: string;
  labels: string[];
  epic: { key: string; name: string } | null;
};

type PanelState = {
  issue: IssueInfo | null;
  loading: boolean;
  shipItConfirmed: boolean;
  activeSkill: string | null;
  result: { ok: boolean; text: string } | null;
  error: string | null;
  setupRunning: boolean;
  setupResult: string | null;
};

// ---------------------------------------------------------------------------
// MCP call helper (runs in the Jira browser sandbox)
// ---------------------------------------------------------------------------

async function callMcp(
  method: string,
  params: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const resp = await fetch(MCP_URL_FALLBACK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!resp.ok) {
    throw new Error(`MCP ${method} → ${resp.status}`);
  }
  const json = (await resp.json()) as Record<string, unknown>;
  if (json.error) {
    const err = json.error as Record<string, unknown>;
    throw new Error(`MCP error: ${err.message ?? JSON.stringify(err)}`);
  }
  return (json.result as Record<string, unknown>) ?? {};
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const App: React.FC = () => {
  const [state, setState] = useState<PanelState>({
    issue: null,
    loading: true,
    shipItConfirmed: false,
    activeSkill: null,
    result: null,
    error: null,
    setupRunning: false,
    setupResult: null,
  });

  // Load issue data on mount via the resolver
  useEffect(() => {
    invoke("atlasData")
      .then((data: unknown) => {
        const d = data as {
          ok?: boolean;
          issue?: IssueInfo;
          mcpUrl?: string;
          error?: string;
        };
        if (!d?.ok) throw new Error(d?.error ?? "Failed to load issue");
        if (!d.issue) throw new Error("No issue in response");
        // If the resolver provided a dynamic MCP URL, store it for later use
        if (d.mcpUrl) {
          console.log(`[atlas] MCP URL from resolver: ${d.mcpUrl}`);
        }
        setState((s: PanelState) => ({
          ...s,
          issue: d.issue!,
          loading: false,
        }));
      })
      .catch((e: unknown) => {
        setState((s: PanelState) => ({
          ...s,
          error: e instanceof Error ? e.message : String(e),
          loading: false,
        }));
      });
  }, []);

  const runSkill = useCallback(
    async (skillName: string) => {
      const issue = state.issue;
      if (!issue || state.activeSkill) return;
      const issueKey = issue.key;

      setState((s: PanelState) => ({
        ...s,
        activeSkill: skillName,
        result: null,
        error: null,
      }));

      try {
        let toolName: string;
        let args: Record<string, unknown>;

        switch (skillName) {
          case "atlas-triage":
            toolName = "atlas.triage_issue";
            // The gate: only allow writes if the human toggled it in the UI
            args = { issueKey, shipItConfirmed: state.shipItConfirmed };
            break;
          case "atlas-review":
            toolName = "atlas.draft_code_review";
            args = { issueKey };
            break;
          case "atlas-testplan":
            toolName = "atlas.build_test_plan";
            args = { issueKey };
            break;
          default:
            throw new Error(`Unknown skill: ${skillName}`);
        }

        const result = await callMcp("tools/call", {
          name: toolName,
          arguments: args,
        });
        // MCP JSON-RPC response: { result: { content: [{ type, text }] } }
        const content = (
          result as { content?: Array<{ type: string; text: string }> }
        ).content;
        const text = content?.[0]?.text ?? JSON.stringify(result, null, 2);

        setState((s: PanelState) => ({
          ...s,
          activeSkill: null,
          result: { ok: true, text },
        }));
      } catch (e) {
        setState((s: PanelState) => ({
          ...s,
          activeSkill: null,
          error: e instanceof Error ? e.message : String(e),
        }));
      }
    },
    [state.issue, state.shipItConfirmed, state.activeSkill]
  );

  // -------------------------------------------------------------------------
  // runSetup — creates the demo ATLS project + 3 issues via user token
  // -------------------------------------------------------------------------
  const runSetup = useCallback(async () => {
    if (state.setupRunning) return;
    setState((s: PanelState) => ({ ...s, setupRunning: true, setupResult: null, error: null }));

    const log: string[] = [];
    const step = (msg: string) => { log.push(msg); console.log(msg); };

    try {
      const PROJECT_KEY = "ATLS";

      // 1. Check if project exists
      let projectId: number;
      let projectKey: string = PROJECT_KEY;

      try {
        const projResp = await requestJira(`/rest/api/3/project/${PROJECT_KEY}`);
        if (projResp.ok) {
          const projJson = (await projResp.json()) as Record<string, unknown>;
          projectId = projJson.id as number;
          step(`Project ${PROJECT_KEY} already exists (id=${projectId})`);
        } else {
          throw new Error("404");
        }
      } catch {
        // 2. Create project
        step(`Creating project ${PROJECT_KEY}…`);
        const createResp = await requestJira("/rest/api/3/project", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectKey: PROJECT_KEY,
            projectName: "Atlas Demo",
            projectTypeKey: "software",
            isPrivate: false,
          }),
        });
        if (!createResp.ok) {
          const body = await createResp.text().catch(() => "");
          throw new Error(`Project creation failed (${createResp.status}): ${body.slice(0, 200)}`);
        }
        const createdJson = (await createResp.json()) as Record<string, unknown>;
        projectId = createdJson.projectId as number;
        step(`Created project ${PROJECT_KEY} (id=${projectId})`);
      }

      // 3. Create issues
      const EPIC_NAME = "Implement Customer Portal CSV export";

      // Epic
      let epicKey: string;
      const epicSearchResp = await requestJira(
        `/rest/api/3/search?jql=${encodeURIComponent(`summary ~ "ATLS epic" AND project = ${PROJECT_KEY}`)}&fields=key&maxResults=1`
      );
      const epicSearchJson = (await epicSearchResp.json().catch(() => ({}))) as Record<string, unknown>;
      const epicIssues = (epicSearchJson.issues as Array<Record<string, unknown>> | undefined) ?? [];
      if (epicIssues.length > 0) {
        epicKey = String(epicIssues[0].key ?? "");
        step(`Epic exists: ${epicKey}`);
      } else {
        const epicResp = await requestJira("/rest/api/3/issue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project: { key: PROJECT_KEY },
            issuetype: { name: "Epic" },
            summary: `ATLS epic: ${EPIC_NAME}`,
            description: "Demo epic for Atlas Codegeist 2026.",
            labels: ["atlas-demo", "epic"],
          }),
        });
        if (!epicResp.ok) {
          const body = await epicResp.text().catch(() => "");
          throw new Error(`Epic creation failed (${epicResp.status}): ${body.slice(0, 200)}`);
        }
        const epicJson = (await epicResp.json()) as Record<string, unknown>;
        epicKey = String(epicJson.key ?? "");
        step(`Created epic: ${epicKey}`);
      }

      // API ticket
      const apiResp = await requestJira("/rest/api/3/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project: { key: PROJECT_KEY },
          issuetype: { name: "Standard" },
          summary: "Add CSV export API endpoint (/api/export.csv)",
          description:
            "Create a GET /api/export.csv endpoint that streams customer records as CSV. " +
            "Must support filtering by date range and return Content-Type: text/csv. " +
            "Cap results at 100 000 rows and stream response chunks.",
          labels: ["atlas-demo", "api"],
          parent: { key: epicKey },
        }),
      });
      if (!apiResp.ok) {
        const body = await apiResp.text().catch(() => "");
        throw new Error(`API ticket creation failed (${apiResp.status}): ${body.slice(0, 200)}`);
      }
      const apiJson = (await apiResp.json()) as Record<string, unknown>;
      const apiTicketKey = String(apiJson.key ?? "");
      step(`Created ticket: ${apiTicketKey}`);

      // Bug ticket
      const bugResp = await requestJira("/rest/api/3/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project: { key: PROJECT_KEY },
          issuetype: { name: "Bug" },
          summary: "Fix login page crash on Safari 15 (CVE-2026-1234)",
          description:
            "Users on Safari 15 report a JS crash: TypeError: null is not iterable " +
            "when the auth token expires and they submit the login form. " +
            "Reproduction: Safari 15 → let token expire → click Submit Login → crash. " +
            "Expected: show Session expired message. Actual: unhandled TypeError, white screen.",
          labels: ["atlas-demo", "bug", "security"],
        }),
      });
      if (!bugResp.ok) {
        const body = await bugResp.text().catch(() => "");
        throw new Error(`Bug ticket creation failed (${bugResp.status}): ${body.slice(0, 200)}`);
      }
      const bugJson = (await bugResp.json()) as Record<string, unknown>;
      const bugTicketKey = String(bugJson.key ?? "");
      step(`Created ticket: ${bugTicketKey}`);

      // 4. (No-op) The epic name is set via the parent link on issue creation.
      // Jira Cloud epics use `summary` as the name, not customfield_10014.

      // 5. Link bug → blocked by → api
      // Jira Cloud v3 issue links use linkID + IDs (numeric), not keys.
      // We need to fetch the issue IDs first.
      try {
        const bugFetchResp = await requestJira(`/rest/api/3/issue/${bugTicketKey}?fields=id`);
        const bugFetchJson = (await bugFetchResp.json()) as Record<string, unknown>;
        const outwardId = ((bugFetchJson.fields as Record<string, unknown>)?.id as number) ?? 0;

        const apiFetchResp = await requestJira(`/rest/api/3/issue/${apiTicketKey}?fields=id`);
        const apiFetchJson = (await apiFetchResp.json()) as Record<string, unknown>;
        const inwardId = ((apiFetchJson.fields as Record<string, unknown>)?.id as number) ?? 0;

        // Find the "is blocked by" link type ID
        const linkTypesResp = await requestJira("/rest/api/3/linkType");
        const linkTypesJson = (await linkTypesResp.json()) as Array<Record<string, unknown>>;
        const blockedByType = linkTypesJson.find((t) => t.name === "is blocked by");
        const linkTypeId = blockedByType ? String(blockedByType.id) : undefined;

        if (linkTypeId && outwardId && inwardId) {
          await requestJira("/rest/api/3/issueLink", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              linkTypeId,
              inwardIssueId: inwardId,
              outwardIssueId: outwardId,
            }),
          });
          step(`Linked: ${bugTicketKey} → ${apiTicketKey} (is blocked by)`);
        } else {
          step(`Issue link skipped (link type ID or issue IDs not resolved)`);
        }
      } catch (e) {
        step(`Issue link failed (non-fatal): ${e instanceof Error ? e.message : String(e)}`);
      }

      const summary = `Demo data ready!\nProject: ${projectKey}\nEpic: ${epicKey}\nAPI ticket: ${apiTicketKey}\nBug: ${bugTicketKey}\n\nOpen ${projectKey}-1 or ${bugTicketKey} in Jira to see Atlas in action.`;
      step(summary);
      setState((s: PanelState) => ({ ...s, setupRunning: false, setupResult: summary }));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setState((s: PanelState) => ({
        ...s,
        setupRunning: false,
        error: `Setup failed: ${msg}`,
      }));
    }
  }, [state.setupRunning]);

  // Loading spinner
  if (state.loading) {
    return (
      <Box padding="space.200">
        <Inline alignInline="center" space="space.100">
          <Spinner size="small" />
          <Text>Loading Atlas…</Text>
        </Inline>
      </Box>
    );
  }

  // Error state (no issue loaded)
  if (state.error && !state.issue) {
    return (
      <Box padding="space.200">
        <Heading size="medium">Atlas Agent</Heading>
        <Text color="color.text.danger">{state.error}</Text>
      </Box>
    );
  }

  const issue = state.issue!;
  const isBlocked = !state.shipItConfirmed;

  return (
    <Box padding="space.200">
      <Stack space="space.100">
        {/* ── Header ────────────────────────────────────────────────────── */}
        <Inline alignInline="center" space="space.100">
          <Heading size="medium">Atlas Agent</Heading>
          <Text size="small" color="color.text.subtle">
            {issue.key}
          </Text>
        </Inline>

        {/* ── Demo Setup button ────────────────────────────────────────── */}
        <Box padding="space.100">
          <Button
            appearance="subtle"
            isDisabled={state.setupRunning}
            onClick={runSetup}
          >
            {state.setupRunning ? "⚙️ Setting up demo data…" : "⚙️ Setup Demo Data"}
          </Button>
          <Text size="xsmall" color="color.text.subtle">
            Creates ATLS project + 3 demo issues if they don't already exist.
          </Text>
          {state.setupResult ? (
            <Stack space="space.025">
              {state.setupResult.split("\n").filter(Boolean).map((line, i) => (
                <Text key={i} size="xsmall" color="color.text.success">{line}</Text>
              ))}
            </Stack>
          ) : null}
        </Box>

        {/* ── Issue summary ─────────────────────────────────────────────── */}
        <Text>{issue.summary}</Text>

        {/* ── Issue metadata ────────────────────────────────────────────── */}
        <Stack space="space.050">
          <Text size="small" color="color.text.subtle">
            Status: {issue.status} · Priority: {issue.priority}
          </Text>
          {issue.epic ? (
            <Text size="small" color="color.text.subtle">
              Epic: {issue.epic.name || issue.epic.key}
            </Text>
          ) : null}
          {issue.labels.length > 0 ? (
            <Text size="small" color="color.text.subtle">
              {issue.labels.join(", ")}
            </Text>
          ) : null}
        </Stack>

        {/* ── Ship-it gate ──────────────────────────────────────────────── */}
        <Box padding="space.100">
          <Button
            appearance={isBlocked ? "warning" : "primary"}
            iconBefore={isBlocked ? "lock" : "ship"}
            onClick={() =>
              setState((s: PanelState) => ({
                ...s,
                shipItConfirmed: !s.shipItConfirmed,
              }))
            }
          >
            {isBlocked
              ? "🔒 Ship-it gate: BLOCKED"
              : "✅ Ship-it gate: UNBLOCKED"}
          </Button>
          <Text size="xsmall" color="color.text.subtle">
            {isBlocked
              ? "Agent can only read. Click to allow writes (triage updates priority)."
              : "Agent may write to this issue. Click to block."}
          </Text>
        </Box>

        {/* ── Skill buttons ─────────────────────────────────────────────── */}
        <Stack space="space.100">
          {/* Triage — the only skill that writes to Jira */}
          <Button
            appearance="primary"
            iconBefore="flag-filled"
            isDisabled={state.activeSkill !== null}
            onClick={() => runSkill("atlas-triage")}
          >
            {state.activeSkill === "atlas-triage"
              ? "Running triage…"
              : "◎ Triage Issue"}
          </Button>
          <Text size="xsmall" color="color.text.subtle">
            Reads issue + history → proposes priority change + comment.
            {isBlocked ? " Write will be blocked until gate is unblocked." : ""}
          </Text>

          {/* Code Review — comment only, no priority writes */}
          <Button
            appearance="subtle"
            iconBefore="edit"
            isDisabled={state.activeSkill !== null}
            onClick={() => runSkill("atlas-review")}
          >
            {state.activeSkill === "atlas-review"
              ? "Drafting review…"
              : "📝 Draft Code Review"}
          </Button>
          <Text size="xsmall" color="color.text.subtle">
            Reads issue → appends a structured review comment.
          </Text>

          {/* Test Plan — TWG-aware, comment only */}
          <Button
            appearance="subtle"
            iconBefore="check-circle-outline"
            isDisabled={state.activeSkill !== null}
            onClick={() => runSkill("atlas-testplan")}
          >
            {state.activeSkill === "atlas-testplan"
              ? "Building test plan…"
              : "🔬 Build Test Plan (TWG)"}
          </Button>
          <Text size="xsmall" color="color.text.subtle">
            Reads issue + Teamwork Graph (epic, linked issues, components) →
            appends a Given/When/Then test plan comment.
          </Text>
        </Stack>

        {/* ── Result ────────────────────────────────────────────────────── */}
        {state.result ? (
          <Box padding="space.100">
            <Text
              size="small"
              color={state.result.ok ? "color.text.success" : "color.text.danger"}
            >
              {state.result.ok ? "✅ " : "❌ "}
              {state.result.text}
            </Text>
          </Box>
        ) : null}

        {/* ── Error ─────────────────────────────────────────────────────── */}
        {state.error ? (
          <Box padding="space.100">
            <Text size="small" color="color.text.danger">
              ❌ {state.error}
            </Text>
          </Box>
        ) : null}

        {/* ── Footer ────────────────────────────────────────────────────── */}
        <Box paddingBlockStart="space.100">
          <Text size="xsmall" color="color.text.subtle">
            Atlas · BYO LLM (Groq) · Zero Forge LLM credits
          </Text>
        </Box>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);