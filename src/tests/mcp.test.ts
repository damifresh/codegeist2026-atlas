// Self-test for the Atlas MCP server (no network, no Forge runtime).
//
//   npm test                       # runs all tests
//   npx vitest run src/tests/mcp.test.ts   # runs just this file
import { describe, expect, it } from "vitest";
import { handleMcpRequest, buildMcpTools, type McpToolSpec } from "../lib/mcp-server";

const llm = {
  baseUrl: "https://example.invalid/v1",
  apiKey: "dummy-key",
  model: "dummy-model",
};

describe("atlas.mcp jsonrpc", () => {
  it("tools/list returns the 5 atlas tools", async () => {
    const out = (await handleMcpRequest(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      llm,
    )) as { result?: { tools: Array<{ name: string }> } };
    const names = out.result?.tools?.map((t) => t.name) ?? [];
    expect(names).toContain("atlas.triage_issue");
    expect(names).toContain("atlas.draft_code_review");
    expect(names).toContain("atlas.jira_get_issue");
    expect(names).toContain("atlas.jira_add_comment");
    expect(names).toContain("atlas.llm_echo");
  });

  it("initialize returns protocolVersion 2025-03-26", async () => {
    const out = (await handleMcpRequest(
      { jsonrpc: "2.0", id: 2, method: "initialize", params: {} },
      llm,
    )) as { result?: { protocolVersion: string; serverInfo?: { name: string } } };
    expect(out.result?.protocolVersion).toBe("2025-03-26");
    expect(out.result?.serverInfo?.name).toBe("atlas");
  });

  it("unknown tool returns -32601", async () => {
    const out = (await handleMcpRequest(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "nope" } },
      llm,
    )) as { error?: { code: number; message: string } };
    expect(out.error?.code).toBe(-32601);
  });

  it("unknown method returns -32601", async () => {
    const out = (await handleMcpRequest(
      { jsonrpc: "2.0", id: 4, method: "nonsense", params: {} },
      llm,
    )) as { error?: { code: number } };
    expect(out.error?.code).toBe(-32601);
  });
});

describe("atlas.mcp tools list shape", () => {
  it("every tool inputSchema is an object", () => {
    const tools = buildMcpTools(llm);
    for (const t of tools) {
      expect(t.inputSchema).toBeTypeOf("object");
      expect(t.inputSchema.type).toBe("object");
    }
  });

  it("triage_issue requires issueKey", () => {
    const tools = buildMcpTools(llm);
    const triage = tools.find((t: McpToolSpec) => t.name === "atlas.triage_issue");
    expect(triage?.inputSchema.required).toContain("issueKey");
  });
});