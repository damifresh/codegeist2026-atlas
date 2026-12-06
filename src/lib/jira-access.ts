// Jira v3 REST access for the Atlas agent.
//
// Uses the REAL @forge/api v8.x surface:
//   - requestJira for Jira Cloud user-scoped reads
//   - asApp() for app-scoped writes (when the issue is the agent's own)
//
// The standard Jira Cloud REST v3 URLs use query params of the form
// /rest/api/3/issue/<KEY>?fields=summary,description,status,...
// and Forge's `route()` helper builds the Route object safely.

import api, { route } from "@forge/api";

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
  // Jira stores description as an ADF (Atlassian Document Format) object,
  // e.g. { type: "doc", version: 1, content: [...] }. String(adf) would
  // produce "[object Object]" — so we hand-roll a flat text extraction
  // that walks the ADF tree and concatenates paragraph text, keeping
  // block boundaries as newlines.
  const rawDesc = f.description;
  const description = rawDesc == null ? undefined : adfToText(rawDesc);
  return {
    key: String(r.key ?? ""),
    summary: String(f.summary ?? ""),
    description,
    status: f.status != null ? String((f.status as Json).name ?? f.status) : undefined,
    priority:
      f.priority != null ? String((f.priority as Json).name ?? f.priority) : undefined,
    labels: Array.isArray(f.labels) ? (f.labels as string[]) : undefined,
    assignee: f.assignee != null ? String((f.assignee as Json).name ?? "") : undefined,
  };
}

/** Flattens an ADF value into plain text. Preserves block-level break hints. */
function adfToText(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v !== "object") return String(v);
  const out: string[] = [];
  const BLOCKS = new Set([
    "paragraph", "heading", "listItem", "codeBlock",
    "tableRow", "blockquote", "hr", "decorativeFragment",
  ]);
  const walk = (node: Json): void => {
    if (node == null || typeof node !== "object") return;
    if (typeof node.text === "string") { out.push(node.text); return; }
    if (Array.isArray(node.content)) {
      for (const c of (node.content as Json[])) walk(c as Json);
      if (BLOCKS.has(String(node.type ?? ""))) out.push("\n");
    }
  };
  walk(v as Json);
  return out.join("").trim();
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
   /**
    * GET /rest/api/3/priority — the set of priority names that EXIST
    * in this Jira site. Different projects use different priority
    * schemes (the TD/Tally project uses Critical/Highest/High/Medium/
    * Low/Lowest/Informational, NOT the Major/Minor/Blocker/Trivial set
    * the Atlas task prompt historically taught the model). A priority
    * update with a non-existent name returns 400
    * "Specify the Priority (id or name) in the string format".
    *
    * The triage skill fetches this list and injects it into the task
    * prompt so the model only proposes priorities that Jira will
    * actually accept. (Read-only; works via asApp in a webtrigger.)
    */
   getPriorities: () => Promise<string[]>;
};

export function createJiraAccess(): JiraAccess {
  return {
    getIssue: (issueKey) =>
      wrap<JiraIssueSnapshot>(async () => {
        // Jira REST v3: GET /rest/api/3/issue/<KEY>?fields=summary,description,...
        //
        // Use asApp() (not requestJira) because the MCP webtrigger
        // is public — visitors on the webtrigger URL carry no user context,
        // so requestJira falls back to the app token. The app token holds
        // project-level grants (including on projects where the *user*
        // is not admin), which is what lets the demo issue reads work
        // without user auth.
        const sr = (await api.asApp().requestJira(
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
        // Use asApp() for the same reason as getIssue (webtrigger has no
        // user context). In-panel calls (via panel.ts / demo-setup.ts)
        // still prefer requestJira — only the MCP path goes through
        // createJiraAccess(), so asApp() is safe here.
        //
        // CRITICAL: this Jira instance requires the comment body in
        // Atlassian Document Format (ADF). A plain `{"body": "text"}`
        // returns 400 "Comment body is not valid!". Wrap plain text
        // in a single-paragraph ADF doc — that shape is accepted.
        const adfBody = {
          type: "doc",
          version: 1,
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: body }],
            },
          ],
        };
        const sr = (await api.asApp().requestJira(
          route`/rest/api/3/issue/${issueKey}/comment`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ body: adfBody }),
          },
        )) as Response;
        if (!sr.ok) throw new Error(`POST failed: ${sr.status}`);
        const r = (await sr.json().catch(() => ({}))) as Json;
        return { ok: true, issueKey, commentId: r.id };
      }),
    getPriorities: () =>
      wrap<string[]>(async () => {
        const sr = (await api.asApp().requestJira(
          route`/rest/api/3/priority`,
          { method: "GET" },
        )) as Response;
        if (!sr.ok) throw new Error(`GET priorities failed: ${sr.status}`);
        const r = (await sr.json()) as Json[];
        return r.map((p) => p && typeof p === "object" ? (p as Json).name as string : "")
          .filter((n) => typeof n === "string" && n !== "");
      }),
  };
}