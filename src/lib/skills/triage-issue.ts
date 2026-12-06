// triage-issue: proposes and (with Ship-it confirmation) applies a
// priority/summary/labels change to a Jira issue based on its content.
import type { AgentConfig, SkillParams, SkillResult } from "../types";
import { runAgent, type ToolRuntime } from "../agent-loop";
import { createJiraAccess } from "../jira-access";

export function buildTriageConfig(
  baseLlm: AgentConfig["llm"],
  priorities: string[],
): AgentConfig {
  // The priority list MUST come from the live site, not a hardcoded set.
  // The Tally/TD project uses Critical/Highest/High/Medium/Low/Lowest/
  // Informational — the Major/Minor/Blocker/Trivial names the historical
  // prompt taught the model do NOT exist there, and a PUT with a missing
  // priority name returns 400. Grounding the prompt in the real scheme is
  // the difference between an honest "prioritized to Major" and a silent
  // failure.
  const prio =
    priorities.length > 0
      ? priorities.join(", ")
      : "Trivial, Minor, Major, Critical, Blocker";
  return {
    llm: baseLlm,
    taskPrompt:
      "Triage the given Jira issue: read summary + description, then propose " +
      `exactly ONE jira.update_issue call that sets priority (one of: ${prio}) ` +
      "and, if missing or misleading, a concise summary. Use the SAME priority " +
      "name (case-sensitive) that appears in that list — Jira rejects any " +
      "other spelling. Also append one jira.add_comment that explains the " +
      "triage in 2 sentences. Then emit a final summary describing what you " +
      "changed and why. When Ship-it is NOT confirmed, skip the update call " +
      "(the harness will block it) and only comment + summarize.",
  };
}

export async function runTriageSkill(
  params: SkillParams,
  llm: AgentConfig["llm"],
): Promise<SkillResult> {
  const jira = createJiraAccess();
  const tools: ToolRuntime = {
    call: async (tc) => {
      try {
        switch (tc.name) {
          case "jira.get_issue":
            // Use the pre-fetched snapshot (from SkillParams.issue) that
            // was injected at the top of the skill. Re-fetching via
            // asApp() inside a webtrigger is unreliable (context loss on
            // second call), so the canonical contract is: trust the
            // snapshot the skill caller pre-grounded.
            return { ok: true, data: (params.issue ?? { key: tc.args.issueKey, summary: "(see pre-fetched snapshot)" }) };
          case "jira.update_issue":
            return {
              ok: true,
              data: await jira.updateIssue(
                tc.args.issueKey as string,
                tc.args.fields as Record<string, unknown>,
              ),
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
            return { ok: false, data: null, error: "unknown tool" };
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { ok: false, data: null, error: msg };
      }
    },
  };
  try {
    // Fetch the site's REAL priority scheme so the model can only propose
    // priorities Jira will accept (a wrong name => 400 on the PUT).
    // Fallback to an empty list on failure: the prompt then degrades to
    // the historical default set, and the harness's loop guard catches
    // any resulting 400 and forces an honest final.
    let priorities: string[] = [];
    try { priorities = await jira.getPriorities(); } catch { /* keep [] */ }
    const res = await runAgent({
      config: buildTriageConfig(llm, priorities),
      ctx: {
        issueKey: params.issueKey,
        shipItConfirmed: !!params.shipItConfirmed,
        issue: params.issue,
      },
      tools,
      maxTurns: 8,
    });
    return { ok: true, summary: res.summary, result: res };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, summary: `triage failed: ${msg}` };
  }
}