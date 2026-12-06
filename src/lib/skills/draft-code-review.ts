// draft-code-review: reads a Jira issue (usually a code-change ticket)
// and emits a structured code-review draft as a comment. Does NOT edit
// the issue, so it's a "safe" skill that never needs Ship-it beyond the
// comment step.
import type { AgentConfig, SkillParams, SkillResult } from "../types";
import { runAgent, type ToolRuntime } from "../agent-loop";
import { createJiraAccess } from "../jira-access";

export function buildCodeReviewConfig(baseLlm: AgentConfig["llm"]): AgentConfig {
  return {
    llm: baseLlm,
    taskPrompt:
      "Draft a code review for the given Jira issue. Treat the issue " +
      "description as the code-change proposal. Call jira.add_comment ONCE " +
      "with a well-structured markdown review containing: " +
      "## Summary (1-3 sentences), " +
      "## What looks good (bullets), " +
      "## Concerns (bullets, each with a 'severity: low|med|high' prefix), " +
      "## Blocking issues (only call out 'Blocker' if actually blocking), " +
      "## Suggested next steps (numbered). " +
      "Then emit a 2-sentence final summary. Do not call jira.update_issue.",
  };
}

export async function runCodeReviewSkill(
  params: SkillParams,
  llm: AgentConfig["llm"],
): Promise<SkillResult> {
  const jira = createJiraAccess();
  const tools: ToolRuntime = {
    call: async (tc) => {
      try {
        switch (tc.name) {
          case "jira.get_issue":
            return {
              ok: true,
              data: await jira.getIssue(tc.args.issueKey as string),
            };
          case "jira.add_comment":
            return {
              ok: true,
              data: await jira.addComment(
                tc.args.issueKey as string,
                tc.args.body as string,
              ),
            };
          default:
            // Code-review skill intentionally refuses structural writes
            return {
              ok: false,
              data: null,
              error: `tool ${tc.name} not allowed in code-review skill`,
            };
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { ok: false, data: null, error: msg };
      }
    },
  };
  try {
    const res = await runAgent({
      config: buildCodeReviewConfig(llm),
      ctx: {
        issueKey: params.issueKey,
        shipItConfirmed: !!params.shipItConfirmed,
        issue: params.issue,
      },
      tools,
      maxTurns: 5,
    });
    return { ok: true, summary: res.summary, result: res };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, summary: `code-review failed: ${msg}` };
  }
}