// Atlas — Rovo Agent entrypoint for Codegeist 2026.
//
// This module is invoked by the Rovo agent runtime. The agent's prompt,
// conversation starters, and action/skill registrations are declared in
// manifest.yml. The JS/TS code here provides the *implementations* of those
// actions (the `function:` handlers pointed to in the manifest).
//
// Surface presented to the Rovo agent:
//   - `triageIssue(payload)`   -> POST /atlas/triage  (manifest action `atlas-triage`)
//   - `draftCodeReview(payload)` -> POST /atlas/review  (manifest action `atlas-review`)
//   - `buildTestPlan(payload)`  -> POST /atlas/testplan  (manifest action `atlas-testplan`)
//   - `handleMcpRequest(body)`  -> POST /mcp  (manifest web trigger)
//   - `handleConfirm(body)`     -> POST /atlas/confirm  (manifest web trigger)
//   - `handleIssueUpdated(body)`-> POST /atlas/issue-updated  (manifest web trigger)
//   - `health()`                -> GET /health

import { handleMcpRequest } from "./lib/mcp-server";
import { runTriageSkill } from "./lib/skills/triage-issue";
import { runCodeReviewSkill } from "./lib/skills/draft-code-review";
import { runTestPlanSkill } from "./lib/skills/build-test-plan";
import type { AgentConfig } from "./lib/types";

// ---------------------------------------------------------------------------
// Runtime LLM config (BYO — no Forge LLM credits used)
// ---------------------------------------------------------------------------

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
        "Wire them via `forge remote-secret` or `forge tunnel` env. " +
        "Optional: ATLAS_LLM_TEMPERATURE (default 0.2), ATLAS_LLM_MAX_TOKENS (default 2048).",
    );
  }
  return { baseUrl, apiKey, model, temperature, maxTokens };
}

// ---------------------------------------------------------------------------
// Action handlers (registered in manifest.yml under `rovo:agent.actions`)
// ---------------------------------------------------------------------------

export async function triageIssue(payload: {
  issueKey: string;
  project?: string;
}): Promise<Record<string, unknown>> {
  console.log(
    `ATLAS ACTION: triageIssue issue=${payload.issueKey} ts=${Date.now()}`,
  );
  const llm = getLLMConfig();
  const result = await runTriageSkill(payload, llm);
  return result;
}

export async function draftCodeReview(payload: {
  issueKey: string;
  prUrl?: string;
}): Promise<Record<string, unknown>> {
  console.log(
    `ATLAS ACTION: draftCodeReview issue=${payload.issueKey} ts=${Date.now()}`,
  );
  const llm = getLLMConfig();
  const result = await runCodeReviewSkill(payload, llm);
  return result;
}

export async function buildTestPlan(payload: {
  issueKey: string;
  project?: string;
}): Promise<Record<string, unknown>> {
  console.log(
    `ATLAS ACTION: buildTestPlan issue=${payload.issueKey} ts=${Date.now()}`,
  );
  const llm = getLLMConfig();
  const result = await runTestPlanSkill(payload, llm);
  return result;
}

// ---------------------------------------------------------------------------
// Web-trigger handlers (registered in manifest.yml under `webTrigger`)
// ---------------------------------------------------------------------------

// Web-trigger handlers must return a WebTriggerResponse:
//   { statusCode: number, headers: Record<string, string[]>, body: string }
// This is NOT the same as a Rovo action handler (which returns a plain object).
// Forge's web trigger runtime only understands the WebTriggerResponse shape
// for `type: dynamic` triggers, so we wrap all web-trigger handlers here.
import type { WebTriggerResponse } from "@forge/api";

function jsonResponse(body: unknown, statusCode = 200): WebTriggerResponse {
  return {
    statusCode,
    headers: { "Content-Type": ["application/json"] },
    body: JSON.stringify(body),
  };
}

export async function handleMcp(event: unknown): Promise<WebTriggerResponse> {
  // Forge webtrigger v2 calls the handler with an event object:
  //   { body: string, method: string, path: string, headers: Record<...>, ... }
  // The JSON-RPC payload is the parsed `event.body` string.
  const rawBody = (event as { body?: unknown })?.body;
  let parsed: unknown;
  try {
    parsed = typeof rawBody === "string" ? JSON.parse(rawBody) : rawBody;
  } catch {
    parsed = null;
  }
  console.log("ATLAS MCP v3.20-STAMP at " + new Date().toISOString() + " — method=tools/*, jsonrpc body keys: " + (parsed && typeof parsed === "object" ? Object.keys(parsed as object).join(",") : String(parsed)));
  const llm = getLLMConfig();
  const out = await handleMcpRequest(parsed, llm);
  return jsonResponse(out, 200);
}

export async function handleConfirm(event: unknown): Promise<WebTriggerResponse> {
  // Forge webtrigger v2 event: { body: string, ... }
  const raw = (event as { body?: unknown })?.body;
  let parsed: Record<string, unknown> = {};
  try { parsed = typeof raw === "string" ? JSON.parse(raw) : (raw as Record<string, unknown> ?? {}); } catch { /* empty */ }
  const issueKey = parsed.issueKey as string | undefined;
  const taskId = parsed.taskId as string | undefined;
  console.log(
    `ATLAS CONFIRM: issue=${issueKey ?? "n/a"} task=${taskId ?? "n/a"} ts=${Date.now()}`,
  );
  return jsonResponse({ ok: true, issueKey: issueKey ?? null, taskId: taskId ?? null });
}

export async function handleIssueUpdated(event: unknown): Promise<WebTriggerResponse> {
  // Forge webtrigger v2 event: { body: string, ... }
  const raw = (event as { body?: unknown })?.body;
  let parsed: Record<string, unknown> = {};
  try { parsed = typeof raw === "string" ? JSON.parse(raw) : (raw as Record<string, unknown> ?? {}); } catch { /* empty */ }
  const issue = (parsed.issue ?? {}) as Record<string, unknown>;
  const issueKey = String(issue.key ?? "unknown");
  console.log(
    `ATLAS ISSUE-UPDATED: key=${issueKey} actor=${JSON.stringify(parsed.user ?? "n/a")}`,
  );
  return jsonResponse({ ok: true, issueKey, status: "scheduled" });
}

export async function health(): Promise<WebTriggerResponse> {
  return jsonResponse({ ok: true, app: "atlas-remote", ts: Date.now() });
}