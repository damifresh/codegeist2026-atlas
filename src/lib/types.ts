// Shared types for the Atlas agent.
import type { JiraIssueSnapshot } from "./jira-access";

export type LLMConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Optional; falls back to 0.2 (cold, for deterministic demo runs). */
  temperature?: number;
  /** Optional; falls back to 2048. */
  maxTokens?: number;
};

export type AgentConfig = {
  llm: LLMConfig;
  /** The task prompt (what the human asks the agent to do). */
  taskPrompt: string;
};

export type AgentTurn = {
  kind: "tool_ok" | "tool_err" | "final" | "blocked" | "invalid";
  model: string;
  parsed: unknown;
  result?: unknown;
};

export type AgentResult = {
  summary: string;
  issuesAffected: string[];
  trace: Array<{
    kind: AgentTurn["kind"];
    model: string;
    parsed: unknown;
    result?: unknown;
  }>;
  turnCount: number;
};

export type SkillParams = {
  issueKey: string;
  /** Human clicked "Ship it" before invoking this skill. Default false. */
  shipItConfirmed?: boolean;
  /** Optional snapshot for the first turn (saves a Jira round trip). */
  issue?: JiraIssueSnapshot;
};

export type SkillResult = {
  ok: boolean;
  summary: string;
  result?: AgentResult;
};