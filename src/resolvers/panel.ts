// Atlas — Jira Issue Panel resolver.
//
// The `jira:issuePanel` resource is `src/frontend/index.tsx`.
// This resolver serves data to that component via `invoke('atlasData')`.
//
// For a jira:issuePanel, the context automatically includes:
//   request.payload.from = { issue: { key, ... }, product: "jira", ... }
//
// All Jira reads go through `api.asUser().requestJira` so the panel
// respects the viewer's own permissions (the same field set the user
// can see in the browser).

import Resolver from "@forge/resolver";
import api, { route } from "@forge/api";

const resolver = new Resolver();

// -------------------------------------------------------------------------
// atlasData — primary resolver called on panel mount
// -------------------------------------------------------------------------
// Returns:
//   {
//     ok: true,
//     issue:  { key, summary, status, priority, labels, epic },
//     mcpUrl: <webtrigger URL for MCP, injected so the panel doesn't hardcode it>,
//     skills: [...]
//   }
//   or { ok: false, error: "..." } on failure.
// -------------------------------------------------------------------------

type AtlasDataResponse = {
  ok: boolean;
  issue?: {
    key: string;
    summary: string;
    status: string;
    priority: string;
    labels: string[];
    epic: { key: string; name: string } | null;
  };
  mcpUrl?: string;
  skills?: unknown[];
  error?: string;
};

// Forge resolver: define(key, callback) where callback receives a single
// request object: { payload: Argument, context: Context }
//
// For a jira:issuePanel, the context is automatically populated with
// `from = { issue: { key, ... }, product: "jira", ... }`.
resolver.define<Record<string, unknown>, AtlasDataResponse>(
  "atlasData",
  async (request) => {
    // The `from` object arrives in request.context (not request.payload).
    // For jira:issuePanel, request.context.from contains the issue.
    const context = request.context as Record<string, unknown>;
    const from = (context?.from ?? request.payload?.from) as
      | Record<string, unknown>
      | undefined;

    const issueKey = (from?.issue as Record<string, unknown>)?.key as
      | string
      | undefined;

    if (!issueKey) {
      return {
        ok: false,
        error: "No Jira issue context — this panel must be opened on an issue",
      };
    }

    try {
      // Fetch the issue via user-scoped request (respects viewer permissions)
      const r = (await api.asUser().requestJira(
        route`/rest/api/3/issue/${issueKey}?fields=key,summary,description,status,priority,labels,assignee,issuelinks`
      )) as Response;

      if (!r.ok) {
        return {
          ok: false,
          error: `Failed to load ${issueKey} (HTTP ${r.status})`,
        };
      }

      const raw = (await r.json()) as Record<string, unknown>;
      const fields = (raw.fields ?? {}) as Record<string, unknown>;
      const status = fields.status as Record<string, unknown> | undefined;
      const priority = fields.priority as Record<string, unknown> | undefined;
      const labels = Array.isArray(fields.labels)
        ? (fields.labels as string[])
        : [];
      const epicRef = fields.customfield_10014 as
        | { key?: string; name?: string }
        | undefined;

      return {
        ok: true,
        issue: {
          key: issueKey,
          summary: String(fields.summary ?? ""),
          status: String(status?.name ?? status ?? "N/A"),
          priority: String(priority?.name ?? priority ?? "N/A"),
          labels,
          epic: epicRef?.key
            ? { key: epicRef.key, name: String(epicRef.name ?? "") }
            : null,
        },
        // The panel uses this URL for MCP calls. In the dev environment this
        // is the webtrigger URL. For production this should be derived from
        // the app's installation context.
        mcpUrl: "https://a392ebb2-572f-4a47-a7d6-05d5c2b52aab.webtrigger.atlassian.app/public/GK-qPE5zaokEgXc0SzOPZz7IVq8",
        skills: [
          {
            name: "atlas.triage_issue",
            label: "Triage Issue",
            description:
              "Analyse this issue and propose a priority change (gated on Ship-it).",
          },
          {
            name: "atlas.draft_code_review",
            label: "Draft Code Review",
            description:
              "Read the issue and append a structured code-review comment.",
          },
          {
            name: "atlas.build_test_plan",
            label: "Build Test Plan",
            description:
              "Read issue + TWG context and append a Given/When/Then test plan comment.",
          },
        ],
      };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Unknown resolver error",
      };
    }
  }
);

export const handler = resolver.getDefinitions();