// Atlas — Rovo Skill entrypoint.
//
// The `rovo:skill` module in the manifest points at this file. The skill's
// prompt and description live in `skills/atlas-skill/SKILL.md`. This module
// provides the `tool` implementations the skill can invoke.
//
// The skill bridges the Rovo agent's natural-language requests to our
// Jira + TWG + LLM toolchain. The three core tools are:
//   - `log_message(payload)` — no-op logger for the skill to use
//   - `call_mcp(body)`       — proxy to the full MCP server
//   - `run_skill(name, payload)` — invoke one of our 3 atlas skills

import { handleMcpRequest } from "./lib/mcp-server";
import { runTriageSkill } from "./lib/skills/triage-issue";
import { runCodeReviewSkill } from "./lib/skills/draft-code-review";
import { runTestPlanSkill } from "./lib/skills/build-test-plan";
import type { AgentConfig } from "./lib/types";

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
    throw new Error("Missing ATLAS_LLM_* env vars (required by skill).");
  }
  return { baseUrl, apiKey, model, temperature, maxTokens };
}

export async function logMessage(payload: { message: string }): Promise<Record<string, unknown>> {
  console.log(`ATLAS SKILL LOG: ${payload.message}`);
  return { ok: true, message: payload.message };
}

export async function callMcp(body: unknown): Promise<Record<string, unknown>> {
  return (await handleMcpRequest(body, getLLMConfig())) as Record<string, unknown>;
}

export async function runSkill(
  payload: { name: string; issueKey?: string; project?: string },
): Promise<Record<string, unknown>> {
  const llm = getLLMConfig();
  switch (payload.name) {
    case "triage":
      return await runTriageSkill({ issueKey: payload.issueKey! }, llm);
    case "review":
      return await runCodeReviewSkill({ issueKey: payload.issueKey! }, llm);
    case "testplan":
      return await runTestPlanSkill({ issueKey: payload.issueKey! }, llm);
    default:
      return { ok: false, error: `Unknown skill: ${payload.name}` };
  }
}