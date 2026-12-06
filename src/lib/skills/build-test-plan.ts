// build-test-plan: reads a Jira issue (a feature or bug ticket) + its
// Teamwork Graph context (epic link, components, linked issues) and
// emits a structured test plan as a comment. Does NOT edit the issue.
//
// Output format (markdown, single comment):
//   ## Test Plan for <ISSUE>
//   ### Scope (one paragraph: what this ticket covers)
//   ### Preconditions (ordered list of what must be true)
//   ### Test Cases (table: ID | When given X | I do Y | Expected Z)
//   ### Risks & Gaps (bullets: what this plan does NOT cover)
//
// The agent grounds *only* in the issue + TWG. It does not invent
// test cases that depend on out-of-scope info.

import type { AgentConfig, SkillParams, SkillResult } from "../types";
import { runAgent, type ToolRuntime } from "../agent-loop";
import { createJiraAccess } from "../jira-access";
import { twig, fmtTwgForPrompt } from "../twg/teamwork-graph";

export function buildTestPlanConfig(baseLlm: AgentConfig["llm"]): AgentConfig {
  return {
    llm: baseLlm,
    taskPrompt:
      "You are drafting a test plan for a Jira issue.\n" +
      "Use jira.get_issue to ground in the issue. The TWG context (epic, links, " +
      "components) will be appended to the issue snapshot in the prompt — use it " +
      "to scope the test cases.\n\n" +
      "Output EXACTLY this format:\n" +
      "## Test Plan for <ISSUE KEY>\n" +
      "### Scope\n<1-2 sentences: what this ticket covers, derived from summary + description>\n" +
      "### Preconditions\n<numbered list, each one must be stated as a verification step>\n" +
      "### Test Cases\n" +
      "| ID | Given | When | Then | Type |\n" +
      "|----|-------|------|------|------|\n" +
      "| TC-01 | ... | ... | ... | happy|\n" +
      "  (5-8 rows; mix happy path, edge case, and 1 failure/error path)\n" +
      "### Risks & Gaps\n" +
      "- what this plan does NOT cover, and why\n\n" +
      "Rules:\n" +
      "  - Do NOT call jira.update_issue (this is a comment-only skill).\n" +
      "  - The test cases MUST be derived from the issue description. If a test " +
      "    case is not derivable, omit it and note it under Risks.\n" +
      "  - Use ATlassian-style Given/When/Then; no Gherkin keywords in prose.\n" +
      "  - Cite at least one TWG context field (epic, link, or component) in the " +
      "    Scope paragraph to show you used the graph.\n" +
      "After emitting the comment, call jira.add_comment ONCE with the full " +
      "markdown, then emit a 2-sentence final summary.",
  };
}

export async function runTestPlanSkill(
  params: SkillParams,
  llm: AgentConfig["llm"],
): Promise<SkillResult> {
  const jira = createJiraAccess();
  try {
    // Pre-ground the agent in the TWG context so the first model turn is rich.
    let twgContextBlock = "(no TWG context retrieved)";
    try {
      const ctx = await twig.getContext(params.issueKey);
      twgContextBlock = fmtTwgForPrompt(ctx);
    } catch {
      twgContextBlock = "(TWG context unavailable; grounding on issue fields only)";
    }

    const tools: ToolRuntime = {
      call: async (tc) => {
        try {
          switch (tc.name) {
            case "jira.get_issue": {
              // Use the pre-fetched snapshot (from SkillParams.issue).
              // Re-fetching asApp() inside a webtrigger sub-tool call is
              // unreliable (context loss on second call). The canonical
              // contract: trust the snapshot the skill caller pre-grounded.
              const snap = (params.issue ?? {
                key: tc.args.issueKey as string,
                summary: "(pre-fetched snapshot)",
              }) as Record<string, unknown>;
              const enriched = {
                ...snap,
                _twgContextBlock: twgContextBlock,
              };
              return { ok: true, data: enriched };
            }
            case "jira.add_comment":
              return {
                ok: true,
                data: await jira.addComment(
                  tc.args.issueKey as string,
                  tc.args.body as string,
                ),
              };
            default:
              return {
                ok: false,
                data: null,
                error: `tool ${tc.name} not allowed in test-plan skill`,
              };
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          return { ok: false, data: null, error: msg };
        }
      },
    };

    const res = await runAgent({
      config: buildTestPlanConfig(llm),
      ctx: {
        issueKey: params.issueKey,
        shipItConfirmed: !!params.shipItConfirmed,
        issue: params.issue,
      },
      tools,
      maxTurns: 6,
    });
    return { ok: true, summary: res.summary, result: res };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, summary: `test-plan failed: ${msg}` };
  }
}