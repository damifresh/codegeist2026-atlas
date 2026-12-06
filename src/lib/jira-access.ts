// Jira v3 REST access for the Atlas agent.
//
// Uses the REAL @forge/api v8.x surface:
//   - requestJira for Jira Cloud user-scoped reads
//   - asApp() for app-scoped writes (when the issue is the agent's own)
//
// The standard Jira Cloud REST v3 URLs use query params of the form
// /rest/api/3/issue/<KEY>?fields=summary,description,status,...
// and Forge's `route()` helper builds the Route object safely.

import api, { route, type Route } from "@forge/api";

export type JiraIssueSnapshot = {
  key: string;
  summary: string;
  description?: string;
  status?: string;
  priority?: string;
  labels?: string[];
  assignee?: string;
};

type Json = Record<string, unknown>;

function wrap<T>(fn: () => Promise<T>): Promise<T> {
  return fn().catch((e: unknown) => {
    const msg =
      e instanceof Error
        ? e.message
        : typeof e === "string"
          ? e
          : JSON.stringify(e);
    throw new Error(`Jira call failed: ${msg}`);
  });
}

function toSnapshot(r: Json): JiraIssueSnapshot {
  const f = (r.fields ?? {}) as Json;
  return {
    key: String(r.key ?? ""),
    summary: String(f.summary ?? ""),
    description: f.description != null ? String(f.description) : undefined,
    status: f.status != null ? String((f.status as Json).name ?? f.status) : undefined,
    priority:
      f.priority != null ? String((f.priority as Json).name ?? f.priority) : undefined,
    labels: Array.isArray(f.labels) ? (f.labels as string[]) : undefined,
    assignee: f.assignee != null ? String((f.assignee as Json).name ?? "") : undefined,
  };
}

export type JiraAccess = {
  getIssue: (issueKey: string) => Promise<JiraIssueSnapshot>;
  /**
   * Update a Jira issue. Uses asApp() so the agent acts as the app,
   * which is the correct Forge pattern for an agent-driven write.
   * The caller MUST have shipItConfirmed=true (handled by the harness
   * in src/lib/agent-loop.ts).
   */
  updateIssue: (
    issueKey: string,
    fields: Record<string, unknown>,
  ) => Promise<unknown>;
  addComment: (issueKey: string, body: string) => Promise<unknown>;
};

export function createJiraAccess(): JiraAccess {
  return {
    getIssue: (issueKey) =>
      wrap<JiraIssueSnapshot>(async () => {
        // Jira REST v3: GET /rest/api/3/issue/<KEY>?fields=summary,description,...
        const sr = (await api.requestJira(
          route`/rest/api/3/issue/${issueKey}?fields=summary,description,status,priority,labels,assignee`,
          { method: "GET" },
        )) as Response;
        if (!sr.ok) throw new Error(`GET failed: ${sr.status}`);
        const r = (await sr.json()) as Json;
        return toSnapshot(r);
      }),
    updateIssue: (issueKey, fields) =>
      wrap<unknown>(async () => {
        const sr = (await api.asApp().requestJira(
          route`/rest/api/3/issue/${issueKey}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields }),
          },
        )) as Response;
        if (!sr.ok) throw new Error(`PUT failed: ${sr.status}`);
        return { ok: true, issueKey };
      }),
    addComment: (issueKey, body) =>
      wrap<unknown>(async () => {
        const sr = (await api.requestJira(
          route`/rest/api/3/issue/${issueKey}/comment`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ body }),
          },
        )) as Response;
        if (!sr.ok) throw new Error(`POST failed: ${sr.status}`);
        const r = (await sr.json().catch(() => ({}))) as Json;
        return { ok: true, issueKey, commentId: r.id };
      }),
  };
}