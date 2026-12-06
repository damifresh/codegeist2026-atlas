// MCP (Model Context Protocol) server exposing the Atlas skills to
// external clients (Junie, JetBrains Air, Claude, etc.).
//
// Wire format: JSON-RPC 2.0 over the Forge webhook body. The MCP spec
// is mature and the shape below is compatible with mcp-stdio/
// mcp-sse style clients. We keep it minimal: tools/list + tools/call.
//
// MCP payloads we emit for tools/list:
//   {
//     "jsonrpc": "2.0", "id": <req.id>,
//     "result": { "tools": [ {name, description, inputSchema}, ... ] }
//   }
// For tools/call:
//   {
//     "jsonrpc": "2.0", "id": <req.id>,
//     "result": { "content": [{type: "text", text: "..."}] }
//   }

import type { AgentConfig } from "./types";
import api, { route } from "@forge/api";
import { runTriageSkill } from "./skills/triage-issue";
import { runCodeReviewSkill } from "./skills/draft-code-review";
import { runTestPlanSkill } from "./skills/build-test-plan";
import { callLLM } from "./agent-loop";
import { createJiraAccess } from "./jira-access";

type Json = Record<string, unknown>;
type JsonRpc = { jsonrpc: string; id?: string | null; method: string; params?: Json };
type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

export type McpToolSpec = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: Json) => Promise<{ content: Array<{ type: "text"; text: string }> }>;
};

export function buildMcpTools(llm: AgentConfig["llm"]): McpToolSpec[] {
  const jira = createJiraAccess();


  return [
    {
      name: "atlas.triage_issue",
      description:
        "Triage a Jira issue (sets priority + summary if confirmed; always comments a 2-sentence triage). " +
        "Set shipItConfirmed=true to allow the structural write.",
      inputSchema: {
        type: "object",
        properties: {
          issueKey: { type: "string" },
          shipItConfirmed: { type: "boolean", default: false },
        },
        required: ["issueKey"],
      },
      async run(args) {
        // Fetch the snapshot up front (through the asApp()-backed
        // jira.getIssue) so the LLM's first prompt is grounded in real
        // issue data, not the "(no issue snapshot provided)" placeholder.
        const issueKey = args.issueKey as string;
        let snapshot;
        try { snapshot = await jira.getIssue(issueKey); }
        catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          return { content: [{ type: "text", text: `error: could not fetch issue snapshot: ${msg}` }] };
        }
        const r = await runTriageSkill(
          {
            issueKey,
            shipItConfirmed: Boolean(args.shipItConfirmed),
            issue: snapshot,
          },
          llm,
        );
        return {
          content: [
            { type: "text", text: r.ok ? r.summary : `error: ${r.summary}` },
          ],
        };
      },
    },
    {
      name: "atlas.draft_code_review",
      description:
        "Append a structured markdown code-review comment to a Jira issue " +
        "based on its existing description. Never edits the issue.",
      inputSchema: {
        type: "object",
        properties: {
          issueKey: { type: "string" },
        },
        required: ["issueKey"],
      },
      async run(args) {
        const issueKey = args.issueKey as string;
        let snapshot;
        try { snapshot = await jira.getIssue(issueKey); }
        catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          return { content: [{ type: "text", text: `error: could not fetch issue snapshot: ${msg}` }] };
        }
        const r = await runCodeReviewSkill(
          { issueKey, shipItConfirmed: false, issue: snapshot },
          llm,
        );
        return {
          content: [
            { type: "text", text: r.ok ? r.summary : `error: ${r.summary}` },
          ],
        };
      },
    },
    {
      name: "atlas.build_test_plan",
      description:
        "Read a Jira issue + its Teamwork Graph context (epic, linked issues, components) " +
        "and append a structured Given/When/Then test plan as a comment. Never edits the issue. " +
        "This is the skill that earns the 'Best Teamwork Graph' bonus — it CONSUMES TWG data.",
      inputSchema: {
        type: "object",
        properties: {
          issueKey: { type: "string" },
        },
        required: ["issueKey"],
      },
      async run(args) {
        const issueKey = args.issueKey as string;
        let snapshot;
        try { snapshot = await jira.getIssue(issueKey); }
        catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          return { content: [{ type: "text", text: `error: could not fetch issue snapshot: ${msg}` }] };
        }
        const r = await runTestPlanSkill(
          { issueKey, shipItConfirmed: false, issue: snapshot },
          llm,
        );
        return {
          content: [
            { type: "text", text: r.ok ? r.summary : `error: ${r.summary}` },
          ],
        };
      },
    },
      {
      name: "atlas.jira_get_issue",
      description: "Fetch a Jira issue snapshot (key, summary, status, priority, labels, assignee).",
      inputSchema: {
        type: "object",
        properties: { issueKey: { type: "string" } },
        required: ["issueKey"],
      },
      async run(args) {
        const snap = await jira.getIssue(args.issueKey as string);
        return {
          content: [{ type: "text", text: JSON.stringify(snap, null, 2) }],
        };
      },
    },
    {
      name: "atlas.jira_list_projects",
      description: "List Jira projects visible to the app token (key, name, id). Used for demo-data bootstrap.",
      inputSchema: { type: "object", properties: {} },
      async run() {
        // asApp() can list projects the app has been granted access to
        const sr = (await api.asApp().requestJira(
          route`/rest/api/3/project?maxResults=50`,
          { method: "GET" },
        )) as Response;
        if (!sr.ok) throw new Error(`list-projects failed: ${sr.status} ${(await sr.text().catch(() => ""))}`);
        const r = (await sr.json()) as Json;
        const list = Array.isArray(r) ? r : ((r as Json).projects ?? []);
        const slim = (list as Json[]).map(p => ({ key: p.key, name: p.name, id: p.id }));
        return { content: [{ type: "text", text: JSON.stringify(slim, null, 2) }] };
      },
    },
    {
      name: "atlas.jira_create_issue",
      description: "Create a Jira issue in a given project. Used for demo-data bootstrap. Tries asUser (requestJira fallback) then asApp.",
      inputSchema: {
        type: "object",
        properties: {
          projectKey: { type: "string" },
          issuetype: { type: "string" },
          summary: { type: "string" },
          description: { type: "string" },
          labels: { type: "array", items: { type: "string" } },
          parentKey: { type: "string" },
        },
        required: ["projectKey", "issuetype", "summary"],
      },
      async run(args) {
        const body: Json = {
          project: { key: args.projectKey },
          issuetype: { name: args.issuetype },
          summary: args.summary,
        };
        if (args.description) body.description = args.description;
        if (args.labels) body.labels = args.labels;
        if (args.parentKey) body.parent = { key: args.parentKey };
        const payload = JSON.stringify(body);

        // Try 1: requestJira (user context; in webtrigger falls back to app token)
        let resp = (await api.requestJira(
          route`/rest/api/3/issue`,
          { method: "POST", headers: { "Content-Type": "application/json" }, body: payload },
        )) as Response;

        let used = "requestJira";
        if (!resp.ok) {
          // Try 2: asApp
          resp = (await api.asApp().requestJira(
            route`/rest/api/3/issue`,
            { method: "POST", headers: { "Content-Type": "application/json" }, body: payload },
          )) as Response;
          used = "asApp";
        }

        const text = await resp.text().catch(() => "");
        let json: Json = {};
        try { json = JSON.parse(text); } catch { /* */ }
        if (!resp.ok) {
          return {
            content: [{ type: "text", text: JSON.stringify({
              ok: false, used, status: resp.status,
              body: text.slice(0, 500),
            }, null, 2) }],
          };
        }
        return { content: [{ type: "text", text: JSON.stringify({
          ok: true, used, key: json.key,
        }, null, 2) }] };
      },
    },
    {
      name: "atlas.jira_create_project",
      description: "Create a Jira project (key, name). Requires app to have project-admin scope. Used for demo-data bootstrap.",
      inputSchema: {
        type: "object",
        properties: {
          projectKey: { type: "string" },
          projectName: { type: "string" },
          projectTypeKey: { type: "string", default: "software" },
        },
        required: ["projectKey", "projectName"],
      },
      async run(args) {
        const body: Json = {
          projectKey: args.projectKey,
          projectName: args.projectName,
          projectTypeKey: args.projectTypeKey ?? "software",
          isPrivate: false,
        };
        const sr = (await api.asApp().requestJira(
          route`/rest/api/3/project`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
        )) as Response;
        if (!sr.ok) throw new Error(`create-project failed: ${sr.status} ${(await sr.text().catch(() => ""))}`);
        const r = (await sr.json()) as Json;
        return { content: [{ type: "text", text: JSON.stringify({ key: r.projectKey ?? args.projectKey, id: r.projectId ?? r.id }, null, 2) }] };
      },
    },
    {
      name: "atlas.jira_add_comment",
      description: "Append a markdown comment to a Jira issue.",
      inputSchema: {
        type: "object",
        properties: {
          issueKey: { type: "string" },
          body: { type: "string" },
        },
        required: ["issueKey", "body"],
      },
      async run(args) {
        await jira.addComment(args.issueKey as string, args.body as string);
        return { content: [{ type: "text", text: "comment added" }] };
      },
    },
    {
      name: "atlas.llm_echo",
      description:
        "One-shot LLM completion against the BYO endpoint (useful for testing the wire path without a Jira call).",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string" },
          maxTokens: { type: "number", default: 256 },
          temperature: { type: "number", default: 0.4 },
        },
        required: ["prompt"],
      },
      async run(args) {
        const out = await callLLM(
          { llm, taskPrompt: "" },
          [
            { role: "user", content: args.prompt as string },
          ],
          (args.maxTokens as number) ?? 256,
          (args.temperature as number) ?? 0.4,
        );
        return { content: [{ type: "text", text: out }] };
      },
    },
  ];
}

function buildError(id: JsonRpc["id"] | undefined, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

export async function handleMcpRequest(
  req: unknown,
  llm: AgentConfig["llm"],
): Promise<JsonRpcResponse> {
  // Support both:
  //   1. A parsed JSON-RPC object (normal path — handleMcp extracts event.body)
  //   2. A raw Forge webtrigger event { body: string, method: "POST", ... }
  //      (defensive fallback in case Forge passes the event through directly)
  let body: JsonRpc;
  if (req !== null && typeof req === "object") {
    const candidate = req as Record<string, unknown>;
    if (typeof candidate.body === "string" && !("jsonrpc" in candidate)) {
      // Raw Forge event — extract and parse the JSON-RPC body
      try { body = JSON.parse(candidate.body); }
      catch { return buildError(null, -32600, "invalid JSON-RPC body inside Forge event"); }
    } else {
      body = candidate as JsonRpc;
    }
  } else {
    body = req as JsonRpc;
  }

  if (!body || typeof body !== "object" || !("jsonrpc" in body)) {
    return buildError(null, -32600, "invalid JSON-RPC request");
  }

  switch (body.method) {
    case "tools/list": {
      const tools = buildMcpTools(llm).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }));
      return { jsonrpc: "2.0", id: body.id ?? null, result: { tools } };
    }
    case "tools/call": {
      const params = body.params as Json;
      const name = String(params?.name ?? "");
      const args = (params?.arguments ?? {}) as Json;
      const tools = buildMcpTools(llm);
      const tool = tools.find((t) => t.name === name);
      if (!tool) {
        return buildError(body.id, -32601, `unknown tool: ${name}`);
      }
      try {
        const out = await tool.run(args);
        return {
          jsonrpc: "2.0",
          id: body.id ?? null,
          result: { content: out.content },
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return buildError(body.id, -32000, msg);
      }
    }
    case "initialize":
      return {
        jsonrpc: "2.0",
        id: body.id ?? null,
        result: {
          protocolVersion: "2025-03-26",
          serverInfo: { name: "atlas", version: "0.0.1" },
          capabilities: { tools: { listChanged: false } },
        },
      };
    case "ping":
      return { jsonrpc: "2.0", id: body.id ?? null, result: {} };
    default:
      return buildError(body.id, -32601, `method not found: ${body.method}`);
  }
}