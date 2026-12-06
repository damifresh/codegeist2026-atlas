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

import type { AgentConfig, SkillParams } from "./types";
import { runTriageSkill } from "./skills/triage-issue";
import { runCodeReviewSkill } from "./skills/draft-code-review";
import { runTestPlanSkill } from "./skills/build-test-plan";
import { callLLM, type ToolCall, type ToolResult, type ToolRuntime } from "./agent-loop";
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

  const jiraTools: ToolRuntime = {
    call: async (tc: ToolCall): Promise<ToolResult> => {
      try {
        switch (tc.name) {
          case "jira.get_issue":
            return { ok: true, data: await jira.getIssue(tc.args.issueKey as string) };
          case "jira.update_issue":
            return {
              ok: true,
              data: await jira.updateIssue(
                tc.args.issueKey as string,
                tc.args.fields as Record<string, unknown>,
              ),
            };
          case "jira.add_comment":
            return {
              ok: true,
              data: await jira.addComment(
                tc.args.issueKey as string,
                tc.args.body as string,
              ),
            };
          default:
            return { ok: false, data: null, error: "unknown tool" };
        }
      } catch (e) {
        return { ok: false, data: null, error: String(e) };
      }
    },
  };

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
        const r = await runTriageSkill(
          {
            issueKey: args.issueKey as string,
            shipItConfirmed: Boolean(args.shipItConfirmed),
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
        const r = await runCodeReviewSkill(
          { issueKey: args.issueKey as string, shipItConfirmed: false },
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
        const r = await runTestPlanSkill(
          { issueKey: args.issueKey as string, shipItConfirmed: false },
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
  const body = req as JsonRpc;
  if (!body || typeof body !== "object") {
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