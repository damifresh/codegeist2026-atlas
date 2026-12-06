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
  // Be LENIENT. llama-3.3-70b (and several other 70b-class models)
  // routinely:
  //   - wraps the JSON in prose or a code fence
  //   - omits the required `reasoning` field
  //   - uses hallucinated snake_case arg keys (issue_key, comment, body)
  //   - wraps a single tool call in a one-element array: [ {...} ]
  //   - leaks an array of multiple tool calls in one turn
  // A strict parser rejects all of those as "invalid", which burns the
  // turn budget (8 x ~2s = ~16s) while the model keeps re-emitting the
  // same malformed shape. The FIX: salvage what the model is actually
  // trying to say, rather than punishing it into a final-summary exit.
  //
  // 1. Strip code fences (``` json ... ```), then find the first
  //    balanced top-level {...} (or extract the first {...} from an
  //    array of them). We do NOT JSON.parse the whole payload — we
  //    hunt for a plausible object inside it.
  const cleaned = content
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  // Find candidate {...} blobs: the first top-level object, or the
  // first element of a top-level array of objects.
  const candidates: Array<Record<string, unknown>> = [];
  const firstObj = firstBalancedObject(cleaned);
  if (firstObj) {
    try {
      const o = JSON.parse(firstObj);
      if (o && typeof o === "object") {
        if (Array.isArray(o)) {
          for (const el of o) if (el && typeof el === "object" && !Array.isArray(el)) candidates.push(el as Record<string, unknown>);
        } else {
          candidates.push(o as Record<string, unknown>);
        }
      }
    } catch { /* not a standalone JSON object — fall through to substring hunt */ }
  }
  if (candidates.length === 0) {
    // Last resort: scan the raw text for the smallest plausible
    // {"tool": "...", "args": {...}} window, even if surrounded by
    // prose. This is intentionally conservative — we only accept a
    // substring that parses as JSON and contains "tool".
    const m = cleaned.match(/{\s*"tool"\s*:.*?}\s*(?:,|\s*(?:\}|$))/s) || cleaned.match(/{\s*"final"\s*:.*?\}/s);
    if (m) {
      try {
        const o: unknown = JSON.parse(m[0]);
        if (o && typeof o === "object" && !Array.isArray(o)) candidates.push(o as Record<string, unknown>);
      } catch { /* give up gracefully below */ }
    }
  }

  for (const o of candidates) {
    // FINAL shape: {"final": true, "summary": "..."}
    if (o.final === true && typeof o.summary === "string" && o.summary.trim() !== "") {
      return { kind: "final", summary: o.summary.trim() };
    }
    // TOOL shape (tolerant): {"tool": <name>, "args": {...}} — the
    // `reasoning` field is NOT required. Accept snake_case alias keys
    // inside args and normalize them to the canonical camelCase names
    // the tool runtime expects.
    if (typeof o.tool === "string" && o.args && typeof o.args === "object" && !Array.isArray(o.args)) {
      const t = o.tool as ToolName;
      const valid = TOOL_SCHEMAS.some((s) => s.name === t);
      if (!valid) continue; // unknown tool name — try the next candidate
      const a = o.args as Record<string, unknown>;
      // Canonical arg normalization: snake_case / alias -> camel.
      const norm: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(a)) {
        if (k === "issue_key") norm["issueKey"] = v;
        else if (k === "issueKey") norm["issueKey"] = v;
        else if (k === "comment" || k === "body" || k === "text") norm["body"] = v;
        else if (k === "fields") norm["fields"] = v;
        else norm[k] = v;
      }
      // A tool call without a usable argument set is not salvageable.
      if (t === "jira.add_comment" && typeof norm.body !== "string") continue;
      if (t === "jira.update_issue" && !(norm.fields && typeof norm.fields === "object")) continue;
      if ((t === "jira.add_comment" || t === "jira.update_issue" || t === "jira.get_issue") && typeof norm.issueKey !== "string") {
        // Maybe the model put the key under a different alias.
        const kAlias = a["key"] ?? a["issue"] ?? a["issue_id"];
        if (typeof kAlias !== "string") continue;
        norm.issueKey = kAlias;
      }
      return { kind: "tool", toolCall: { name: t, args: norm } };
    }
  }
  return { kind: "invalid" };
}

/** Returns the first balanced top-level {...} substring, or null if none. */
function firstBalancedObject(s: string): string | null {
  let start = -1;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === "\\") { esc = true; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === "{") { if (depth === 0) start = i; depth++; }
    else if (c === "}") {
      depth--;
      if (depth === 0 && start >= 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Scans every RAW model output captured in the trace for a jira.add_comment
 * tool call the loop never executed. The main case: the model emits TWO
 * JSON objects in one message (e.g. update_issue followed by add_comment);
 * parseModelResponse executes only the first, and the second is silently
 * dropped — but the model *believes* both ran, so its final summary lies
 * about the comment. Instead of posting a placeholder, the harness can
 * recover the model's actual comment text from the raw output and post
 * that. Returns the LAST such body found (the most recent intent wins),
 * or null if no executable comment body exists anywhere in the trace.
 */
function salvageCommentFromTrace(trace: AgentResult["trace"]): string | null {
  // Iterate in reverse so the most recent intent wins.
  for (let i = trace.length - 1; i >= 0; i--) {
    const entry = trace[i];
    // Only raw model output (not harness-injected notes).
    if (entry.model.length === 0 || entry.model.startsWith("(")) continue;
    // Walk every balanced object in the raw text, not just the first —
    // the comment may be the second object of a two-object message.
    let rest = entry.model;
    while (rest.length > 0) {
      const objText = firstBalancedObject(rest);
      if (!objText) break;
      try {
        const o: unknown = JSON.parse(objText);
        if (
          o &&
          typeof o === "object" &&
          !Array.isArray(o) &&
          (o as Record<string, unknown>).tool === "jira.add_comment"
        ) {
          const a = (o as Record<string, unknown>).args as
            | Record<string, unknown>
            | undefined;
          if (a) {
            const body =
              a.body ?? a.comment ?? a.text;
            if (typeof body === "string" && body.trim() !== "") {
              return body;
            }
          }
        }
      } catch {
        /* not valid JSON — keep scanning the rest of the message */
      }
      // Continue after this object (handles concatenated JSON objects).
      rest = rest.slice(objText.length);
    }
  }
  return null;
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
  // Track what ACTUALLY executed, so a final summary can never claim a
  // comment was posted (or a write attempted) that the loop never made.
  // llama-3.3-70b is known to emit {"final":true} on turn 0 with a
  // plausible-sounding recap that describes work it never performed.
  let executedCommentTools = 0;
  let earlyFinalRejected = false;
  // DIAGNOSTIC (temporary): real tool-error strings, collected as the loop
  // runs, so the honest fallback can quote what Jira actually said.
  const lastToolErrors: string[] = [];
  // Capture the comment body the model INTENDED to post (from its tool
  // calls, parsed or salvaged) so the deterministic fallback can post the
  // REAL triage text instead of an "auto-generated" placeholder. This is
  // what makes the demo honest: the caption can say "Atlas triaged and
  // commented" because the comment ACTUALLY contains the triage.
  let intendedCommentBody: string | undefined;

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
    // DIAGNOSTIC (temporary, v3.21): log EVERY turn's parse outcome + the
    // raw model output (first 300 chars). This is the ground truth for the
    // "why did the run end with zero tool calls" question — the loop used
    // to swallow the model's raw responses into a trace array that was
    // discarded before reaching the MCP response. REMOVE after diagnosis.
    console.log(
      "ATLAS TURN: turn=" + turn + " kind=" + parsed.kind +
        (parsed.kind === "tool" ? " tool=" + parsed.toolCall.name + " args=" + JSON.stringify(parsed.toolCall.args) : "") +
        (parsed.kind === "final" ? " summary=" + JSON.stringify(parsed.summary) : "") +
        " rawModel=" + JSON.stringify(content.slice(0, 300)),
    );
    if (parsed.kind === "final") {
      // Early-final guard: if the model emitted a final summary on a
      // later-than-expected turn without posting its comment, reject it
      // ONCE and force the real work. llama-3.3-70b is known to
      // short-circuit to a plausible recap on turn 0. We only reject
      // early finals that didn't post a comment — a blocked write that
      // DID post its comment is legitimate and must not be bounced.
      if (executedCommentTools < 1 && !earlyFinalRejected && turn < maxTurns - 1) {
        earlyFinalRejected = true;
        trace.push({
          kind: "invalid",
          model: content,
          parsed: { final: true, rejected: true, reason: "no comment posted yet" },
        });
        messages.push({ role: "assistant", content });
        messages.push({
          role: "user",
          content:
            "You emitted a final summary without calling any tool. That is not acceptable. " +
            "You MUST call jira.add_comment right now with the 2-sentence triage, " +
            "and (if Ship-it is confirmed) the jira.update_issue call the task asks for. " +
            "Only after the tool call succeeds may you emit the final summary. " +
            "Do NOT describe work you have not executed.",
        });
        continue;
      }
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
    // DIAGNOSTIC (temporary): the tool error used to be invisible outside
    // the trace, which made it impossible to tell whether a failed
    // add_comment was a Jira 4xx, an asApp() token issue, or a timeout.
    // Log every call outcome to the Forge app logs with a unique prefix
    // so `forge logs` can grep it. REMOVE after the v3.19 diagnosis.
    console.log(
      "ATLAS LOOP: turn=" + turn + " tool=" + tc.name +
        " ok=" + result.ok +
        (result.ok ? "" : " error=" + JSON.stringify(result.error)),
    );
    if (!result.ok && result.error) {
      // Remember the failure so the honest fallback can quote the REAL
      // Jira error instead of guessing. (Dedupe: only distinct messages.)
      if (!lastToolErrors.includes(result.error)) lastToolErrors.push(result.error);
    }
    if (result.ok) {
      // Count actually-executed comment writes. This is the ground truth
      // the early-final guard and the honest-fallback rely on: a comment
      // only counts when the Jira API accepted it.
      if (tc.name === "jira.add_comment") {
        executedCommentTools += 1;
      }
      // Capture the body of any successful or attempted comment so the
      // deterministic fallback (if a LATER attempt fails) can still post
      // the REAL triage text. Overwritten each turn; last one wins.
      if (tc.name === "jira.add_comment" && typeof tc.args.body === "string") {
        intendedCommentBody = tc.args.body;
      }
      trace.push({ kind: "tool_ok", model: content, parsed: { tool: tc.name, args: tc.args }, result });
      messages.push({ role: "assistant", content });
      messages.push({
        role: "user",
        content: `Tool ${tc.name} succeeded. Result:\n${JSON.stringify(result.data).slice(0, 4000)}`,
      });
    } else {
      // A FAILED comment attempt still tells us what the model wanted to
      // say — remember it so the deterministic fallback can post the REAL
      // triage text (the failure to post is what triggers the fallback).
      if (tc.name === "jira.add_comment" && typeof tc.args.body === "string") {
        intendedCommentBody = tc.args.body;
      }
      trace.push({ kind: "tool_err", model: content, parsed: { tool: tc.name, args: tc.args }, result });
      messages.push({ role: "assistant", content });
      messages.push({
        role: "user",
        content: `Tool ${tc.name} FAILED: ${result.error}. Decide whether to retry with corrected args or stop.`,
      });
    }
    onTurn?.(trace[trace.length - 1]);
  }

  if (executedCommentTools < 1) {
      // Deterministic fallback: the model never got a comment accepted
      // (it short-circuited to a final summary, or its add_comment JSON
      // was malformed, or it emitted the comment in the SAME message as
      // another tool call and only the first object was executed). The
      // demo still needs a real comment on the issue — so the HARNESS
      // posts the triage text itself. Priority of sources:
      //   1. intendedCommentBody — a comment the model emitted as a
      //      parsed tool call that succeeded or failed during the loop.
      //   2. salvageCommentFromTrace — a comment body found buried in the
      //      RAW model output (e.g. the second object of a two-object
      //      message the parser only ever executes the first of).
      //   3. a grounding note (last resort; the issue still gets a
      //      truthful marker of what happened).
      const salvaged = salvageCommentFromTrace(trace);
      const body =
        intendedCommentBody ??
        salvaged ??
        "Atlas: this run ended before posting its triage comment. " +
          "The intended recap: see the issue description for context. " +
          `(grounding: ${ctx.issueKey})`;
      try {
        const note = await tools.call({
          name: "jira.add_comment",
          args: { issueKey: ctx.issueKey, body },
        });
        if (note.ok) {
          executedCommentTools += 1;
          trace.push({
            kind: "tool_ok",
            model: "(harness-injected triage comment)",
            parsed: { tool: "jira.add_comment", args: { issueKey: ctx.issueKey, body: body.slice(0, 80) + "…" } },
            result: note,
          });
        }
      } catch {
        /* never let an injected note crash the run */
      }
      const executed = toolCalls
        .filter((t) => t.name !== "jira.get_issue")
        .map((t) => t.name);
      finalSummary =
        `No tool calls were executed in this run. ${
          executed.length > 0 ? "Attempted: " + [...new Set(executed)].join(", ") + ". " : ""
        }` +
        (executedCommentTools >= 1
          ? "The harness posted the intended triage comment itself (deterministic fallback); see the issue for the actual triage text."
          : "Atlas stopped before posting anything; see the injected grounding note on the issue for what was attempted.");
      // DIAGNOSTIC (temporary): quote the REAL tool errors, so the caller
      // no longer has to guess whether Jira rejected the body, the token,
      // or the request timed out. Remove with the ATLAS LOOP logging.
      if (lastToolErrors.length > 0) {
        finalSummary +=
          " | tool errors: " + [...new Set(lastToolErrors)].slice(0, 3).join(" | ");
      }
    } else if (finalSummary === undefined) {
      // The model posted a comment but the loop still ended without an
      // accepted final summary (it burned the turn budget after posting).
      // Do NOT clobber a final summary the loop already accepted: when the
      // model emitted a final and the loop broke on it, finalSummary is
      // already set and must survive to the result.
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