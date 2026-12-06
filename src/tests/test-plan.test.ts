// Smoke test: build_test_plan skill
//  1. With a mocked Jira + mocked LLM, the skill emits at least one
//     jira.add_comment call containing a markdown test plan.
//  2. The TWG adapter is consulted (getContext is called).
//  3. The skill never calls jira.update_issue (it's comment-only).
//  4. The result has a final summary from the LLM.

import { describe, expect, it, vi, afterEach } from "vitest";
import { runTestPlanSkill } from "../lib/skills/build-test-plan";

const twgCalls: Array<{ issueKey: string }> = [];

vi.mock("../lib/twg/teamwork-graph", async () => {
  return {
    fmtTwgForPrompt: (ctx: unknown) =>
      JSON.stringify({
        note: "mock-fmt",
        root: (ctx as { root?: { key?: string } }).root?.key ?? "unknown",
      }),
    twig: {
      getContext: async (issueKey: string) => {
        twgCalls.push({ issueKey });
        return {
          root: { key: issueKey, summary: "Test Plan Sample", type: "issue" as const, site: "jira" as const },
          inbound: [{
            type: "is parent of",
            from: { key: "PROJ-100", summary: "Epic: Implement Customer Portal", type: "issue" as const },
            to: { key: issueKey, summary: "Test Plan Sample", type: "issue" as const },
          }],
          outbound: [{
            type: "is related to",
            from: { key: issueKey, summary: "Test Plan Sample", type: "issue" as const },
            to: { key: "PROJ-101", summary: "Design: Customer Portal UI", type: "issue" as const },
          }],
          projectKey: "PROJ",
          projectName: "Customer Portal",
          labels: ["feature", "twg-tested"],
          components: ["backend-api"],
          epicKey: "PROJ-100",
          epicName: "Epic: Implement Customer Portal",
          priority: "High",
        };
      },
    },
  };
});

vi.mock("../lib/jira-access", async () => {
  return {
    createJiraAccess: () => ({
      getIssue: async (issueKey: string) => ({
        key: issueKey,
        summary: "Add CSV export to customer portal",
        description: "Allow users to export all their data as CSV.",
        status: "To Do",
        priority: "High",
        labels: ["feature"],
      }),
      updateIssue: async () => { throw new Error("not expected in test-plan skill"); },
      addComment: async (issueKey: string, body: string) => ({
        ok: true,
        issueKey,
        commentId: "c12345",
        textPreview: body.slice(0, 80),
      }),
    }),
  };
});

function scriptedLlm(scripts: string[]) {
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

afterEach(() => {
  vi.unstubAllGlobals();
  twgCalls.length = 0;
});

describe("atlas.build_test_plan skill", () => {
  it("consults TWG and emits a structured test-plan comment", async () => {
    const issue = {
      key: "PROJ-1",
      summary: "Add CSV export to customer portal",
      description: "Allow users to export all their data as CSV.",
      status: "To Do",
      priority: "High",
      labels: ["feature"],
    };

    const TEST_PLAN_MD = [
      "## Test Plan for PROJ-1",
      "",
      "### Scope",
      "This ticket covers the CSV export feature, linked to Epic: Implement Customer Portal.",
      "",
      "### Preconditions",
      "1. A customer account exists with at least 3 records.",
      "",
      "### Test Cases",
      "| ID | Given | When | Then | Type |",
      "|----|-------|------|------|------|",
      "| TC-01 | Account with 3 records | Click Export CSV | Download a valid CSV | happy |",
      "| TC-02 | Account with 0 records | Click Export CSV | Empty CSV with header only | edge |",
      "",
      "### Risks & Gaps",
      "- Pagination of exports over 10k rows is NOT covered.",
    ].join("\n");

    scriptedLlm([
      JSON.stringify({
        tool: "jira.get_issue",
        args: { issueKey: "PROJ-1" },
        reasoning: "Grounding in the issue",
      }),
      JSON.stringify({
        tool: "jira.add_comment",
        args: { issueKey: "PROJ-1", body: TEST_PLAN_MD },
        reasoning: "Drafting the test plan as a comment",
      }),
      JSON.stringify({ final: true, summary: "Test plan posted as a comment." }),
    ]);

    const result = await runTestPlanSkill(
      { issueKey: "PROJ-1", issue, shipItConfirmed: false },
      { baseUrl: "https://example.invalid/v1", apiKey: "x", model: "test-model" },
    );

    expect(result.ok).toBe(true);
    // TWG was consulted for this issue:
    expect(twgCalls.some((c) => c.issueKey === "PROJ-1")).toBe(true);
    // Final summary came from the model:
    expect(result.summary).toMatch(/test plan/i);
    // A comment was added (the LLM called jira.add_comment):
    const commentCall = result.result?.trace.find(
      (t) => t.kind === "tool_ok" && (t.parsed as { tool?: string }).tool === "jira.add_comment"
    );
    expect(commentCall).toBeTruthy();
    // The skill NEVER edits the issue (comment-only):
    const updateCall = result.result?.trace.find(
      (t) => t.kind === "tool_ok" && (t.parsed as { tool?: string }).tool === "jira.update_issue"
    );
    expect(updateCall).toBeUndefined();
  });
});