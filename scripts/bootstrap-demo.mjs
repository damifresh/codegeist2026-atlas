#!/usr/bin/env node
/**
 * bootstrap-demo.mjs
 *
 * One-time terminal bootstrap: creates the ATLS project + 3 demo issues
 * directly via Jira REST API, bypassing the Forge app-token scope limit.
 *
 * Usage:
 *   JIRA_BEARER_TOKEN=<token> node scripts/bootstrap-demo.mjs
 *
 * The token can be obtained from:
 *   1. Jira browser console: document.cookie → find JWT or use an
 *      OAuth 2.0 token from Atlassian's account settings.
 *   2. A Personal Access Token from https://id.atlassian.com/manage-profile/security/api-tokens
 *
 * Idempotent — safe to re-run.
 */

// bootstrap-demo.mjs
//
// One-time terminal bootstrap: creates the ATLS project + 3 demo issues
// directly via Jira REST API, bypassing the Forge app-token scope limit.
//
// Usage (pick ONE):
//   JIRA_BEARER_TOKEN=<atlassian-api-token> node scripts/bootstrap-demo.mjs
//   JIRA_COOKIE="JSESSIONID=..; atlassian-..=..; " node scripts/bootstrap-demo.mjs
//
// A Jira API token:  https://id.atlassian.com/manage-profile/security/api-tokens
// A cookie header:   Jira → F12 → Network → any request → Request Headers →
//                    copy the entire `cookie:` value. Auto-detected: if
// JIRA_COOKIE is set we send it as `Cookie:`, else JIRA_BEARER_TOKEN as
// `Authorization: Bearer`.
//
// Idempotent — safe to re-run.
//
// On success prints a JSON evidence block to stdout (last line) so a parent
// script can feed keys into refresh-broll.sh:
//   { "projectKey","epicKey","apiKey","bugKey","linkApplied","authMode" }

const BASE = "https://one-atlas-cdgn.atlassian.net";
const BEARER = process.env.JIRA_BEARER_TOKEN;
const COOKIE = process.env.JIRA_COOKIE;

let AUTH_MODE = null;
const H = { "Content-Type": "application/json" };
if (BEARER) {
  AUTH_MODE = "bearer";
  H["Authorization"] = `Bearer ${BEARER}`;
} else if (COOKIE) {
  AUTH_MODE = "cookie";
  H["Cookie"] = COOKIE;
}

if (!AUTH_MODE) {
  console.error(
    "Usage: JIRA_BEARER_TOKEN=<token> node scripts/bootstrap-demo.mjs\n" +
      "   or: JIRA_COOKIE=\"<cookie header value>\" node scripts/bootstrap-demo.mjs"
  );
  process.exit(1);
}

async function jira(method, path, body) {
  const url = `${BASE}${path}`;
  const opts = {
    method,
    headers: H,
  };
  if (body) opts.body = JSON.stringify(body);
  const resp = await fetch(url, opts);
  const text = await resp.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: resp.status, ok: resp.ok, json };
}

function step(msg) { console.log(`\n\u2139  ${msg}`); }

async function main() {
  step("Bootstrap starting…");

  // 1. Check / create project ATLS
  step("Checking project ATLS…");
  let project;
  const check = await jira("GET", "/rest/api/3/project/ATLS");
  if (check.ok) {
    project = check.json;
    step(`Project ATLS exists (id=${project.id})`);
  } else {
    step("Creating project ATLS…");
    const create = await jira("POST", "/rest/api/3/project", {
      projectKey: "ATLS",
      projectName: "Atlas Demo",
      projectTypeKey: "software",
      isPrivate: false,
    });
    if (!create.ok) {
      console.error("FAILED to create project:", create.status, create.json);
      process.exit(1);
    }
    project = create.json;
    step(`Created project ATLS (id=${project.projectId ?? project.id})`);
  }
  const projectId = project.projectId ?? project.id;

  // 2. Ensure components
  for (const name of ["Frontend", "API", "Testing"]) {
    const c = await jira("POST", "/rest/api/3/component", { name, projectId });
    if (c.ok) step(`Component "${name}" (id=${c.json.id})`);
    else step(`Component "${name}" already exists or skipped`);
  }

  // 3. Epic
  step("Creating epic…");
  const epicJQL = 'summary ~ "ATLS epic" AND project = ATLS';
  const epicSearch = await jira("GET", `/rest/api/3/search?jql=${encodeURIComponent(epicJQL)}&fields=key&maxResults=1`);
  let epicKey;
  if (epicSearch.ok && epicSearch.json.issues?.length > 0) {
    epicKey = epicSearch.json.issues[0].key;
    step(`Epic exists: ${epicKey}`);
  } else {
    const epic = await jira("POST", "/rest/api/3/issue", {
      project: { key: "ATLS" },
      issuetype: { name: "Epic" },
      summary: "ATLS epic: Implement Customer Portal CSV export",
      description: "Demo epic for Atlas Codegeist 2026.",
      labels: ["atlas-demo", "epic"],
    });
    if (!epic.ok) {
      console.error("FAILED to create epic:", epic.status, epic.json);
      process.exit(1);
    }
    epicKey = epic.json.key;
    step(`Created epic: ${epicKey}`);
  }

  // 4. API ticket (Standard, parent = epic)
  step("Creating API ticket…");
  const apiJQL = 'summary ~ "CSV export API" AND project = ATLS';
  const apiSearch = await jira("GET", `/rest/api/3/search?jql=${encodeURIComponent(apiJQL)}&fields=key&maxResults=1`);
  let apiKey;
  if (apiSearch.ok && apiSearch.json.issues?.length > 0) {
    apiKey = apiSearch.json.issues[0].key;
    step(`API ticket exists: ${apiKey}`);
  } else {
    const api = await jira("POST", "/rest/api/3/issue", {
      project: { key: "ATLS" },
      issuetype: { name: "Standard" },
      summary: "Add CSV export API endpoint (/api/export.csv)",
      description:
        "Create a GET /api/export.csv endpoint that streams customer records as CSV. " +
        "Must support filtering by date range and return Content-Type: text/csv. " +
        "Cap results at 100 000 rows and stream response chunks.",
      labels: ["atlas-demo", "api"],
      parent: { key: epicKey },
    });
    if (!api.ok) {
      console.error("FAILED to create API ticket:", api.status, api.json);
      process.exit(1);
    }
    apiKey = api.json.key;
    step(`Created API ticket: ${apiKey}`);
  }

  // 5. Bug ticket
  step("Creating bug ticket…");
  const bugJQL = 'summary ~ "Safari 15" AND project = ATLS';
  const bugSearch = await jira("GET", `/rest/api/3/search?jql=${encodeURIComponent(bugJQL)}&fields=key&maxResults=1`);
  let bugKey;
  if (bugSearch.ok && bugSearch.json.issues?.length > 0) {
    bugKey = bugSearch.json.issues[0].key;
    step(`Bug ticket exists: ${bugKey}`);
  } else {
    const bug = await jira("POST", "/rest/api/3/issue", {
      project: { key: "ATLS" },
      issuetype: { name: "Bug" },
      summary: "Fix login page crash on Safari 15 (CVE-2026-1234)",
      description:
        "Users on Safari 15 report a JS crash: TypeError: null is not iterable " +
        "when the auth token expires and they submit the login form. " +
        "Reproduction: Safari 15 → let token expire → click Submit Login → crash. " +
        "Expected: show Session expired message. Actual: unhandled TypeError, white screen.",
      labels: ["atlas-demo", "bug", "security"],
    });
    if (!bug.ok) {
      console.error("FAILED to create bug ticket:", bug.status, bug.json);
      process.exit(1);
    }
    bugKey = bug.json.key;
    step(`Created bug ticket: ${bugKey}`);
  }

  // 6. Link bug → blocked by → api
  step("Linking bug to API ticket (is blocked by)…");
  let linkApplied = false;
  try {
    const bugFetch = await jira("GET", `/rest/api/3/issue/${bugKey}?fields=id`);
    const apiFetch = await jira("GET", `/rest/api/3/issue/${apiKey}?fields=id`);
    const outwardId = bugFetch.json.fields?.id;
    const inwardId = apiFetch.json.fields?.id;

    const linkTypes = await jira("GET", "/rest/api/3/linkType");
    const blockedByType = (linkTypes.json ?? []).find((t) => t.name === "is blocked by");
    const linkTypeId = blockedByType?.id;

    if (linkTypeId && outwardId && inwardId) {
      const link = await jira("POST", "/rest/api/3/issueLink", {
        linkTypeId,
        inwardIssueId: inwardId,
        outwardIssueId: outwardId,
      });
      if (link.ok) {
        linkApplied = true;
        step(`Linked: ${bugKey} → ${apiKey} (is blocked by)`);
      } else {
        step(`Link failed: ${link.status}`);
      }
    } else {
      step("Link skipped (could not resolve link type or issue IDs)");
    }
  } catch (e) {
    step(`Link failed (non-fatal): ${e.message}`);
  }

  console.log("\n\u2705 Demo data ready!");
  console.log(`   Project:  ATLS (id=${projectId})`);
  console.log(`   Epic:     ${epicKey}`);
  console.log(`   API:      ${apiKey}`);
  console.log(`   Bug:      ${bugKey}`);
  console.log(`   Link:     ${linkApplied ? "applied" : "NOT applied"}`);
  console.log(`\n   Open https://one-atlas-cdgn.atlassian.net/browse/ATLS in Jira to verify.`);

  // Machine-readable evidence block (last stdout line) for refresh-broll.sh
  console.log(
    JSON.stringify({
      projectKey: "ATLS",
      epicKey,
      apiKey,
      bugKey,
      linkApplied,
      authMode: AUTH_MODE,
    })
  );
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});