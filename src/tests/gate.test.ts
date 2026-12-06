// The ship-it gate — the single most important behavior in Atlas.
//
// If this test ever goes red, the whole "human-in-the-loop" story
// that the hackathon judges are reading about is false. Three
// invariants are proven here:
//
//   1. shipItConfirmed=false  →  a model that emits a valid
//       jira.update_issue call gets REFUSED at the harness
//       level. No Jira-boundary call is made; the model is
//       told to stop and summarize.
//
//   2. shipItConfirmed=true   →  the same model output goes
//       through; the Jira tool IS invoked.
//
//   3. On the refused path, the model still produces a final
//       summary (the human reads *why* the agent stopped).
//
// We mock the global `fetch` (the BYO-LLM endpoint) so the test
// is fully offline and deterministic.

import { describe, expect, it, vi, afterEach } from "vitest";
import { runAgent } from "../lib/agent-loop";
import type { ToolRuntime } from "../lib/agent-loop";
import { buildTriageConfig } from "../lib/skills/triage-issue";

type Json = Record<string, unknown>;

function makeMockTools(): { runtime: ToolRuntime; calls: Json[] } {
  const calls: Json[] = [];
  const runtime: ToolRuntime = {
    call: async (tc) => {
      calls.push({ name: tc.name, args: tc.args });
      switch (tc.name) {
        case "jira.get_issue":
          return { ok: true, data: { key: tc.args.issueKey as string, summary: "Test" } };
        case "jira.update_issue":
          return { ok: true, data: { ok: true, issueKey: tc.args.issueKey as string } };
        case "jira.add_comment":
          return { ok: true, data: { ok: true, issueKey: tc.args.issueKey as string } };
        default:
          return { ok: false, data: null, error: `unknown tool ${tc.name}` };
      }
    },
  };
  return { runtime, calls };
}

/** Mock global fetch to return a scripted LLM response. */
function setScriptedLlm(scripts: string[]) {
  let i = 0;
  const fakeFetch = async (_url: unknown) => {
    const body = JSON.stringify({
      choices: [{ message: { content: scripts[Math.min(i, scripts.length - 1)] } }],
    });
    i += 1;
    return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
  };
  vi.stubGlobal("fetch", fakeFetch);
}

const ISSUE = {
  key: "PROJ-1",
  summary: "Critical outage in payments",
  description: "POD is down",
  status: "In Progress",
  priority: "Major",
  labels: [] as string[],
};

const CONFIG = buildTriageConfig(
  {
    baseUrl: "https://example.invalid/v1",
    apiKey: "x",
    model: "test-model",
  },
  ["Trivial", "Minor", "Major", "Critical", "Blocker"],
);

const WRITE_PAYLOAD = JSON.stringify({
  tool: "jira.update_issue",
  args: { issueKey: "PROJ-1", fields: { priority: { name: "Blocker" } } },
  reasoning: "This looks critical",
});
const SUMMARY_PAYLOAD = JSON.stringify({ final: true, summary: "Triage complete." });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Atlas ship-it gate (the whole safety story)", () => {
  it("REFUSES a jira.update_issue write when shipItConfirmed=false", async () => {
    const { runtime, calls } = makeMockTools();
    setScriptedLlm([WRITE_PAYLOAD, SUMMARY_PAYLOAD]);

    const result = await runAgent({
      config: CONFIG,
      ctx: { issueKey: "PROJ-1", shipItConfirmed: false, issue: ISSUE },
      tools: runtime,
      maxTurns: 4,
    });

    expect(calls.find((c) => c.name === "jira.update_issue")).toBeUndefined();
    expect(typeof result.summary).toBe("string");
    expect(result.summary.length).toBeGreaterThan(5);
    const blockedTurn = result.trace.find((t) => t.kind === "blocked");
    expect(blockedTurn).toBeTruthy();
  });

  it("ALLOWs a jira.update_issue write when shipItConfirmed=true", async () => {
    const { runtime, calls } = makeMockTools();
    setScriptedLlm([WRITE_PAYLOAD, SUMMARY_PAYLOAD]);

    const result = await runAgent({
      config: CONFIG,
      ctx: { issueKey: "PROJ-1", shipItConfirmed: true, issue: ISSUE },
      tools: runtime,
      maxTurns: 4,
    });

    const writeCall = calls.find((c) => c.name === "jira.update_issue");
    expect(writeCall).toBeTruthy();
    expect((writeCall as { args: { fields: { priority: { name: string } } } }).args.fields.priority.name).toBe("Blocker");
    expect(result.summary.length).toBeGreaterThan(5);
    expect(result.trace.find((t) => t.kind === "blocked")).toBeUndefined();
    expect(result.turnCount).toBeGreaterThanOrEqual(2);
  });
});