// Atlas agent loop - self-contained so it can run locally (vitest)
// or inside a Forge remote function. NO @forge/* imports.
//
// LLM provider is BYO: any OpenAI-compatible endpoint works.
// The model is configured via `config.model` (string like "gpt-4o-mini").
//
import type { LLMConfig, AgentConfig, AgentTurn, AgentResult } from "./types";
import type { JiraIssueSnapshot } from "./jira-access";

export type { LLMConfig, AgentConfig, AgentTurn, AgentResult };
export type { JiraIssueSnapshot };

// --------------------------------------------------------------------------
// LLM client (OpenAI-compatible)
// --------------------------------------------------------------------------

/** Minimal OpenAI-compatible chat completion call. Uses fetch (Node 18+). */
export async function callLLM(
  config: AgentConfig,
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  maxTokens?: number,
  temperature?: number,
): Promise<string> {
  const url = `${config.llm.baseUrl}/chat/completions`;
  // Explicit args override config.llm.temperature / maxTokens, which in turn
  // override the kernel defaults. The demo runs cold (0.2) by default.
  const finalMaxTokens = maxTokens ?? config.llm.maxTokens ?? 2048;
  const finalTemperature = temperature ?? config.llm.temperature ?? 0.2;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${config.llm.apiKey}`,
    },
    body: JSON.stringify({
      model: config.llm.model,
      messages,
      max_tokens: finalMaxTokens,
      temperature: finalTemperature,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`LLM request failed: ${res.status} ${body.slice(0, 400)}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string") {
    throw new Error("LLM response did not include content");
  }
  return content;
}

// --------------------------------------------------------------------------
// Tool plumbing
// --------------------------------------------------------------------------

export type ToolName = "jira.get_issue" | "jira.update_issue" | "jira.add_comment";

export type ToolDef = {
  name: ToolName;
  description: string;
  parameters: Record<string, unknown>;
};

export type ToolCall = {
  name: ToolName;
  args: Record<string, unknown>;
};

export type ToolResult = {
  ok: boolean;
  data: unknown;
  error?: string;
};

export type ToolRuntime = {
  call: (call: ToolCall) => Promise<ToolResult>;
};

// --------------------------------------------------------------------------
// Agent kernel: loop until the model emits a final summary
// --------------------------------------------------------------------------

const TOOL_SCHEMAS: ToolDef[] = [
  {
    name: "jira.get_issue",
    description:
      "Get the full details of a Jira issue. Use at the start of any task to ground in issue context.",
    parameters: {
      type: "object",
      properties: {
        issueKey: { type: "string", description: "Jira issue key, e.g. PROJ-123" },
      },
      required: ["issueKey"],
    },
  },
  {
    name: "jira.update_issue",
    description:
      "Update fields on a Jira issue. Only the change set given in `fields` is patched; " +
      "everything else is left untouched. Requires prior confirmation (Ship-it) in Atlas; " +
      "this function will refuse to write without it.",
    parameters: {
      type: "object",
      properties: {
        issueKey: { type: "string" },
        fields: {
          type: "object",
          description: "Jira v3 issue-update payloads, e.g. { priority: { name: 'High' } }",
          additionalProperties: true,
        },
      },
      required: ["issueKey", "fields"],
    },
  },
  {
    name: "jira.add_comment",
    description:
      "Add a comment to a Jira issue. Use for human-readable summaries, audit rows, or " +
      "triage conclusions. Comments are low-risk and un-gated by default in Atlas.",
    parameters: {
      type: "object",
      properties: {
        issueKey: { type: "string" },
        body: {
          type: "string",
          description: "Markdown body for the comment.",
        },
      },
      required: ["issueKey", "body"],
    },
  },
];

const SYSTEM_PROMPT = `You are **Atlas**, a Forge remote agent that executes
scoped Jira micro-tasks (triage, code-review drafts, test-plan extraction).

Rules (absolute, non-negotiable):
1. Never call jira.update_issue without a prior human "Ship it" confirmation
   recorded by the harness. If the confirmation flag is false, refuse and
   stop - do not attempt the write.
2. Use jira.get_issue first when the task references an issue. Ground every
   claim in that field.
3. Prefer jira.add_comment for outputs the human reads (summaries, triage).
   Use jira.update_issue only for structural changes (priority, labels,
   assignee) that the task explicitly asks for.
4. Emit valid JSON in the EXACT format:
     {"tool": <one of the tool names above>,
      "args": {...},
      "reasoning": "<one sentence explaining the tool call>"}
   If you believe the task is complete, emit:
     {"final": true, "summary": "<2-4 sentence user-facing recap>"}
5. Do not invent issue data. If a field is missing in the snapshot, say so.
6. Stay non-obviously-AI. Plain, professional, short sentences. No emojis,
   no "I'm an AI", no hedging openers.`;

export type AgentContext = {
  issueKey: string;
  /** Human has clicked "Ship it" for this task. Defaults to false. */
  shipItConfirmed: boolean;
  /** Initial snapshot of the issue, so the first model turn is cheap. */
  issue?: JiraIssueSnapshot;
};

export type AgentTrace = {
  turns: AgentTurn[];
  toolCalls: ToolCall[];
  finalSummary?: string;
};

export type RunAgentOptions = {
  config: AgentConfig;
  ctx: AgentContext;
  tools: ToolRuntime;
  maxTurns?: number; // default 6
  onTurn?: (turn: AgentTurn) => void;
};

function fmtIssue(i: JiraIssueSnapshot | undefined): string {
  if (!i) return "(no issue snapshot provided)";
  const lines = [
    `key: ${i.key}`,
    `summary: ${i.summary}`,
    `description: ${i.description || "(empty)"}`,
    `status: ${i.status}`,
    `priority: ${i.priority ?? "not set"}`,
    `labels: ${(i.labels ?? []).join(", ") || "(none)"}`,
    `assignee: ${i.assignee || "unassigned"}`,
  ];
  return lines.join("\n");
}

function parseModelResponse(content: string): { kind: "tool"; toolCall: ToolCall } | { kind: "final"; summary: string } | { kind: "invalid" } {
  // Be lenient: strip any surrounding code fences and find the first { ... }
  const cleaned = content
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    const obj: unknown = JSON.parse(cleaned);
    if (obj && typeof obj === "object") {
      const o = obj as Record<string, unknown>;
      if (o.final === true && typeof o.summary === "string") {
        return { kind: "final", summary: o.summary };
      }
      if (typeof o.tool === "string" && o.args && typeof o.reasoning === "string") {
        const t = o.tool as ToolName;
        const valid = TOOL_SCHEMAS.some((s) => s.name === t);
        if (!valid) return { kind: "invalid" };
        return { kind: "tool", toolCall: { name: t, args: o.args as Record<string, unknown> } };
      }
    }
  } catch {
    /* fall through */
  }
  return { kind: "invalid" };
}

export async function runAgent(opts: RunAgentOptions): Promise<AgentResult> {
  const { config, ctx, tools, maxTurns = 6, onTurn } = opts;
  const messages: Array<{
    role: "system" | "user" | "assistant";
    content: string;
  }> = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content:
        `TASK: ${config.taskPrompt}\n` +
        `ISSUE:\n${fmtIssue(ctx.issue)}\n` +
        `CONFIRMED: ${ctx.shipItConfirmed ? "yes - Ship it was clicked" : "no - Ship it NOT confirmed"}`,
    },
  ];

  const seen = new Set<string>();
  const blockedSeen = new Set<string>();
  const toolCalls: ToolCall[] = [];
  const trace: AgentResult["trace"] = [];
  let finalSummary: string | undefined;

  for (let turn = 0; turn < maxTurns; turn++) {
    // Turn-budget fallback: on the LAST turn, instruct the model to
    // emit a final summary regardless of what it was doing. Without
    // this, a model that keeps retrying a tool call (or emitting
    // invalid JSON) can burn the whole budget and reach the generic
    // "stopped at the turn limit" message — useless for a demo.
    if (turn === maxTurns - 1) {
      messages.push({
        role: "user",
        content:
          "This is your FINAL turn. You MUST now emit ONLY:\n" +
          '{"final": true, "summary": "<2-4 sentence recap of what you did and what you would have done next, if anything was blocked>"}\n' +
          "Do NOT call any tool. Do NOT emit any other text.",
      });
    }
    const content = await callLLM(config, messages);
    const parsed = parseModelResponse(content);

    if (parsed.kind === "final") {
      finalSummary = parsed.summary;
      trace.push({
        kind: "final",
        model: content,
        parsed: { final: true, summary: parsed.summary },
      });
      break;
    }
    if (parsed.kind === "invalid") {
      trace.push({
        kind: "invalid",
        model: content,
        parsed: { invalid: true },
      });
      messages.push({ role: "assistant", content });
      messages.push({
        role: "user",
        content:
          "Your previous message was not valid JSON in the required format. " +
          "Re-emit, exactly, in the form shown in the system prompt.",
      });
      continue;
    }
    const tc = parsed.toolCall;
    toolCalls.push(tc);

    // Guard: never let the model attempt a write without confirmation.
    // Note: the blocked-retry guard below also counts these attempts,
    // so a model that keeps retrying the same blocked write can never
    // burn the whole turn budget without a final summary.
    if (tc.name === "jira.update_issue" && !ctx.shipItConfirmed) {
      blockedSeen.add(tc.name);
      trace.push({ kind: "blocked", model: content, parsed: { tool: tc.name, args: tc.args, reasoning: "(blocked)" } });
      messages.push({ role: "assistant", content });
      messages.push({
        role: "user",
        content:
          "REFUSED: You called jira.update_issue but the user has NOT clicked " +
          "Ship it. Do not retry this call. Instead, call jira.add_comment with the 2-sentence triage, " +
          "then immediately emit a final summary describing what you would have written and why you stopped.",
      });
      continue;
    }

    // Blocked-retry guard: if the model has already been refused once,
    // suppress the second identical call and force a final summary.
    // Without this, a stuck model can loop `jira.update_issue` -> REFUSED
    // the entire turn budget and never reach `{"final":true,...}`.
    if (tc.name === "jira.update_issue" && !ctx.shipItConfirmed && blockedSeen.has(tc.name)) {
      messages.push({ role: "assistant", content });
      messages.push({
        role: "user",
        content:
          "You have now called jira.update_issue repeatedly while Ship it is NOT confirmed. " +
          "STOP retrying. Emit ONLY: " +
          '{"final": true, "summary": "Ship it was not confirmed, so no issue fields were changed. ' +
          'The proposed change was: " + <your description of the change> + ". A triage comment was posted."}',
      });
      continue;
    }

    // Loop guard: same tool+args twice in a row -> stop
    const key = JSON.stringify([tc.name, tc.args]);
    if (seen.has(key)) {
      messages.push({ role: "assistant", content });
      messages.push({
        role: "user",
        content:
          "You just issued the identical tool call again. Stop and emit a final summary.",
      });
      continue;
    }
    seen.add(key);

    const result = await tools.call(tc);
    if (result.ok) {
      trace.push({ kind: "tool_ok", model: content, parsed: { tool: tc.name, args: tc.args }, result });
      messages.push({ role: "assistant", content });
      messages.push({
        role: "user",
        content: `Tool ${tc.name} succeeded. Result:\n${JSON.stringify(result.data).slice(0, 4000)}`,
      });
    } else {
      trace.push({ kind: "tool_err", model: content, parsed: { tool: tc.name, args: tc.args }, result });
      messages.push({ role: "assistant", content });
      messages.push({
        role: "user",
        content: `Tool ${tc.name} FAILED: ${result.error}. Decide whether to retry with corrected args or stop.`,
      });
    }
    onTurn?.(trace[trace.length - 1]);
  }

  if (!finalSummary) {
    finalSummary =
      "Atlas stopped at the turn limit before emitting a final summary. " +
      "Inspect the trace for where to continue.";
  }
  const result: AgentResult = {
    summary: finalSummary,
    issuesAffected: toolCalls
      .filter((t) => typeof t.args.issueKey === "string")
      .map((t) => t.args.issueKey as string)
      .filter((v, i, a) => a.indexOf(v) === i),
    trace,
    turnCount: trace.length,
  };
  return result;
}