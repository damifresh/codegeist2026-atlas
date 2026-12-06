// Forge remote-function entrypoint for the Atlas app.
//
// This file is REPLACED by Forge CLI's `forge init --remote` with code that
// imports from @forge/api and @forge/rovo. The hand-written version here
// documents the intended routes, uses a lightweight shim (the local
// @forge/apis stub) so it compiles + tests before `forge login`.
//
// Surface the harness needs from Forge:
//   - POST /mcp                       -> handleMcpRequest(req.body, llmConfig)
//   - POST /atlas/confirm             -> record "Ship it" for (issueKey, taskId)
//   - POST /atlas/issue-updated       -> trigger triage on jira.issue_updated
//   - GET  /health                    -> 200 { ok: true, app: "atlas-remote" }

import type { AgentConfig } from "./lib/types";
import { handleMcpRequest } from "./lib/mcp-server";

// --------------------------------------------------------------------------
// Runtime LLM config (BYO - no Forge LLM credits used)
// --------------------------------------------------------------------------

function getLLMConfig(): AgentConfig["llm"] {
  const baseUrl = process.env.ATLAS_LLM_BASE_URL;
  const apiKey = process.env.ATLAS_LLM_API_KEY;
  const model = process.env.ATLAS_LLM_MODEL;
  const temperature = process.env.ATLAS_LLM_TEMPERATURE
    ? parseFloat(process.env.ATLAS_LLM_TEMPERATURE)
    : undefined;
  const maxTokens = process.env.ATLAS_LLM_MAX_TOKENS
    ? parseInt(process.env.ATLAS_LLM_MAX_TOKENS, 10)
    : undefined;
  if (!baseUrl || !apiKey || !model) {
    throw new Error(
      "Missing ATLAS_LLM_BASE_URL/ATLAS_LLM_API_KEY/ATLAS_LLM_MODEL env vars. " +
        "Wire them via `forge` remote-secret or `forge tunnel` env. " +
        "Optional: ATLAS_LLM_TEMPERATURE (default 0.2), ATLAS_LLM_MAX_TOKENS (default 2048).",
    );
  }
  return { baseUrl, apiKey, model, temperature, maxTokens };
}

type Handler = (req: {
  body: unknown;
  status: (code: number) => { json: (b: unknown) => void };
  json: (b: unknown) => void;
}) => void | Promise<void>;

function handler(h: Handler): Handler {
  return async (req) => {
    try {
      await h(req);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      try {
        req.status(500);
      } catch {
        /* res.status may be a no-op stub */
      }
      req.json({ ok: false, error: msg });
    }
  };
}

const routes: Record<string, Handler> = {
  "POST /mcp": handler(async (req) => {
    let out: { jsonrpc?: string; error?: { code?: number; message?: string } };
    try {
      out = (await handleMcpRequest(
        req.body,
        getLLMConfig(),
      )) as typeof out;
    } catch (e) {
      out = {
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: e instanceof Error ? e.message : String(e),
        },
      };
    }
    req.json(out);
  }),

  "POST /atlas/confirm": handler(async (req) => {
    const body = (req.body ?? {}) as { issueKey?: string; taskId?: string };
    if (!body.issueKey) {
      req.status(400);
      req.json({ ok: false, error: "issueKey required" });
      return;
    }
    console.log(
      `ATLAS CONFIRM: issue=${body.issueKey} task=${body.taskId ?? "n/a"} ts=${Date.now()}`,
    );
    req.json({ ok: true, issueKey: body.issueKey, taskId: body.taskId ?? null });
  }),

  "POST /atlas/issue-updated": handler(async (req) => {
    const jbody = (req.body ?? {}) as Record<string, unknown>;
    const issue = (jbody.issue ?? {}) as Record<string, unknown>;
    const issueKey = String(issue.key ?? "unknown");
    console.log(
      `ATLAS ISSUE-UPDATED: key=${issueKey} actor=${JSON.stringify(jbody.user ?? "n/a")}`,
    );
    req.json({ ok: true, issueKey, status: "scheduled" });
  }),

  "GET /health": handler(async (req) => {
    req.json({ ok: true, app: "atlas-remote", ts: Date.now() });
  }),
};

export { routes, getLLMConfig };

// In production the Forge router is:
//   const app = @forge/api
//   app router:
//     app.addWebTrigger("mcp", "/mcp", ...)
//   See https://developer.atlassian.com/platform/forge/remote/essentials/
//
// For local vitest: `import { routes } from "./index"; routes["GET /health"]({ body:{}, json(b){ ... }, status(){ return this } })`