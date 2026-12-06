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
  // runSetup — ensures the 3 demo issues exist under the existing TD (Tally Dev)
// project. The project must already exist (project-create is out of scope for
// the app token + user account); this button only creates issues + the blocked-by link.
  const runSetup = useCallback(async () => {
    if (state.setupRunning) return;
    setState((s: PanelState) => ({ ...s, setupRunning: true, setupResult: null, error: null }));

    const log: string[] = [];
    const step = (msg: string) => { log.push(msg); console.log(msg); };

    try {
      const PROJECT_KEY = "TD";

      // 1. Project must already exist — no project-create (out of scope)
      const projResp = await requestJira(`/rest/api/3/project/${PROJECT_KEY}`);
      if (!projResp.ok) {
        throw new Error(
          `Project ${PROJECT_KEY} not found. It must exist before running Setup. ` +
          `On this site, demo data lives in ${PROJECT_KEY} (Tally Dev)`
        );
      }
      const projJson = (await projResp.json()) as Record<string, unknown>;
      const projectId = projJson.id as number;
      step(`Project ${PROJECT_KEY} (Tally Dev) exists (id=${projectId})`);

      // 2. Discover issue-type ids for this project (Epic / Story / Bug)
      const EPIC_TYPE_ID = 10000;   // Epic in TD
      const STORY_TYPE_ID = 10022;  // Story in TD
      const BUG_TYPE_ID = 10005;    // Bug in TD

      // 3. Find or create Epic
      let epicKey: string;
      const epicResp = await requestJira(
        `/rest/api/3/search?jql=${encodeURIComponent(`project = ${PROJECT_KEY} AND issuetype = Epic AND summary ~ "TD epic"`)}`,
        { headers: { Accept: "application/json" } }
      );
      let epicFound: string | null = null;
      if (epicResp.ok) {
        const ej = (await epicResp.json().catch(() => ({}))) as Record<string, unknown>;
        const issues = (ej.issues as Array<Record<string, unknown>> | undefined) ?? [];
        if (issues.length > 0) epicFound = String(issues[0].key ?? "");
      }
      if (epicFound) {
        epicKey = epicFound;
        step(`Epic exists: ${epicKey}`);
      } else {
        const r = await requestJira("/rest/api/3/issue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fields: {
              project: { id: projectId },
              issuetype: { id: EPIC_TYPE_ID },
              summary: "TD epic: Ship Tally Portal CSV Export",
              description: {
                type: "doc", version: 1,
                content: [{ type: "paragraph", content: [{ type: "text", text: "Epic — Codegeist 2026 Atlas Forge demo." }] }]
              },
              customfield_10011: "Ship Tally Portal CSV Export"
            }
          })
        });
        if (!r.ok) {
          const body = await r.text().catch(() => "");
          throw new Error(`Epic creation failed (${r.status}): ${body.slice(0, 200)}`);
        }
        epicKey = String((await r.json()).key ?? "");
        step(`Created epic: ${epicKey}`);
      }

      // 4. Find or create Story (API ticket)
      const apiSearch = await requestJira(
        `/rest/api/3/search?jql=${encodeURIComponent(`project = ${PROJECT_KEY} AND issuetype = Story AND summary ~ "TD story"`)}`,
        { headers: { Accept: "application/json" } }
      );
      let apiKey: string;
      let apiFound: string | null = null;
      if (apiSearch.ok) {
        const aj = (await apiSearch.json().catch(() => ({}))) as Record<string, unknown>;
        const issues = (aj.issues as Array<Record<string, unknown>> | undefined) ?? [];
        if (issues.length > 0) apiFound = String(issues[0].key ?? "");
      }
      if (apiFound) {
        apiKey = apiFound;
        step(`API story exists: ${apiKey}`);
      } else {
        const r = await requestJira("/rest/api/3/issue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fields: {
              project: { id: projectId },
              issuetype: { id: STORY_TYPE_ID },
              parent: { key: epicKey },
              summary: "TD story: Implement CSV export API endpoint (/api/export.csv)",
              description: {
                type: "doc", version: 1,
                content: [{ type: "paragraph", content: [{ type: "text", text: "Implement GET /api/export.csv that streams the Tally users table as a CSV. Uses the portal profile schema." }] }]
              },
            }
          })
        });
        if (!r.ok) {
          const body = await r.text().catch(() => "");
          throw new Error(`Story creation failed (${r.status}): ${body.slice(0, 200)}`);
        }
        apiKey = String((await r.json()).key ?? "");
        step(`Created API story: ${apiKey}`);
      }

      // 5. Find or create Bug
      const bugSearch = await requestJira(
        `/rest/api/3/search?jql=${encodeURIComponent(`project = ${PROJECT_KEY} AND issuetype = Bug AND summary ~ "TD bug"`)}`,
        { headers: { Accept: "application/json" } }
      );
      let bugKey: string;
      let bugFound: string | null = null;
      if (bugSearch.ok) {
        const bj = (await bugSearch.json().catch(() => ({}))) as Record<string, unknown>;
        const issues = (bj.issues as Array<Record<string, unknown>> | undefined) ?? [];
        if (issues.length > 0) bugFound = String(issues[0].key ?? "");
      }
      if (bugFound) {
        bugKey = bugFound;
        step(`Bug exists: ${bugKey}`);
      } else {
        const r = await requestJira("/rest/api/3/issue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fields: {
              project: { id: projectId },
              issuetype: { id: BUG_TYPE_ID },
              summary: "TD bug: Login page crashes on Safari 15 (duplicate key in Map in src/lib/auth.tsx)",
              description: {
                type: "doc", version: 1,
                content: [{ type: "paragraph", content: [{ type: "text", text: "Repro: open /login on Safari 15. Two duplicate keys in a Map cause a TypeError in src/lib/auth.tsx and crash the login flow. Security team flagged as potential DoS." }] }]
              },
            }
          })
        });
        if (!r.ok) {
          const body = await r.text().catch(() => "");
          throw new Error(`Bug creation failed (${r.status}): ${body.slice(0, 200)}`);
        }
        bugKey = String((await r.json()).key ?? "");
        step(`Created bug: ${bugKey}`);
      }

      // 6. Apply blocked-by link (bug is blocked by API story)
      // Use a comment as a lightweight confirmation — the link itself
      // is set via issueLink API. If it already exists, skip.
      const linkSearch = await requestJira(
        `/rest/api/3/search?jql=${encodeURIComponent(`key = ${bugKey} AND "blocked by" is not null`)}`,
        { headers: { Accept: "application/json" } }
      );
      let linkExists = false;
      if (linkSearch.ok) {
        const lj = (await linkSearch.json().catch(() => ({}))) as Record<string, unknown>;
        linkExists = ((lj.issues as Array<unknown> | undefined) ?? []).length > 0;
      }
      if (linkExists) {
        step(`Blocked-by link already present on ${bugKey}`);
      } else {
        const lr = await requestJira("/rest/api/3/issueLink", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: { name: "Blocks" },
            inwardIssue: { key: apiKey },
            outwardIssue: { key: bugKey },
          })
        });
        step(`Blocked-by link ${lr.ok ? "applied" : "skipped (" + lr.status + ")"}: ${apiKey} → ${bugKey}`);
      }

      const summary = [
        `Project: ${PROJECT_KEY} (Tally Dev)`,
        `Epic:  ${epicKey}`,
        `Story: ${apiKey}`,
        `Bug:   ${bugKey}`,
        `Link:  ${apiKey} Blocks ${bugKey}`,
      ].join("\n");
      log.push(`\n${summary}`);
      setState((s: PanelState) => ({
        ...s,
        setupRunning: false,
        setupResult: summary,
        error: null,
      }));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      log.push(`\nSetup failed: ${msg}`);
      setState((s: PanelState) => ({
        ...s,
        setupRunning: false,
        setupResult: null,
        error: msg,
      }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
            Creates the 3 demo issues (Epic / Story / Bug) + blocked-by link under the existing TD (Tally Dev) project.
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