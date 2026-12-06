// Atlas — Demo Data Setup (invoke via webtrigger, safe to re-run)
//
// Creates a "Atlas Demo" Jira project with real issue topology
// (epic → sub-tasks + issue links + components) for the Codegeist demo.
// Idempotent: checks each resource before creating it.
//
// IMPORTANT: All Jira API calls use `route` with template-literal syntax
// where the path segments are static strings and only safe, validated
// values (project keys, issue keys) are interpolated. This satisfies
// Forge's path-manipulation guards.

import api, { route, type Route } from "@forge/api";

type J = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Jira helper wrappers — USER token (asUser)
//
// The app token (api.requestJira) gets 400 on project creation because it
// lacks admin scope on this instance. The user token (api.asUser().requestJira)
// impersonates the user who triggered the function, which HAS project admin
// rights on the developer site. This lets us drive setup from terminal via:
//   forge function invoke --fn atlasDemoSetup
// or via the webtrigger with an Authorization: Bearer header.
// ---------------------------------------------------------------------------

async function jiraGet<R = J>(r: Route, init?: Record<string, unknown>): Promise<R> {
  const resp = (await api.asUser().requestJira(r, init ?? {})) as Response;
  if (!resp.ok) throw new Error(`GET → ${resp.status}: ${(await resp.text().catch(() => ""))}`);
  return resp.json() as Promise<R>;
}

async function jiraPost<R = J>(r: Route, body: unknown): Promise<R> {
  const resp = (await api.asUser().requestJira(r, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })) as Response;
  if (!resp.ok) throw new Error(`POST → ${resp.status}: ${(await resp.text().catch(() => ""))}`);
  return resp.json() as Promise<R>;
}

async function jiraPut<R = J>(r: Route, body: unknown): Promise<R> {
  const resp = (await api.asUser().requestJira(r, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })) as Response;
  if (!resp.ok) throw new Error(`PUT → ${resp.status}: ${(await resp.text().catch(() => ""))}`);
  return resp.json() as Promise<R>;
}

// ---------------------------------------------------------------------------
// Ensure a project exists
// ---------------------------------------------------------------------------

// The project key to use for the demo. If the "ATLS" project doesn't exist
// and creation is not permitted, we fall back to any existing software
// project on the site.
const PREFERRED_PROJECT_KEY = "ATLS";

async function ensureProject(): Promise<{ key: string; id: number }> {
  // 1. Check if ATLS already exists
  try {
    const r = await jiraGet<J>(route`/rest/api/3/project/${PREFERRED_PROJECT_KEY}`);
    console.log(`[setup] Project ${PREFERRED_PROJECT_KEY} exists (id=${r.id})`);
    return { key: PREFERRED_PROJECT_KEY, id: r.id as number };
  } catch {
    // 404 — fall through to creation attempt
  }

  // 2. Try to create ATLS
  try {
    const created = await jiraPost<J>(route`/rest/api/3/project`, {
      projectKey: PREFERRED_PROJECT_KEY,
      projectName: "Atlas Demo",
      projectTypeKey: "software",
      isPrivate: false,
    });
    console.log(`[setup] Created project ${created.projectKey}`);
    return { key: created.projectKey as string, id: created.projectId as number };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`[setup] Could not create ATLS: ${msg}`);
  }

  // 3. Fall back: find any existing software project on the site.
  // Jira Cloud v3 returns { projects: [...], startAt, maxResults, total }
  try {
    const listResp = await jiraGet<J>(
      route`/rest/api/3/project?maxResults=5&expand=lead,url`
    );
    const respObj = listResp as J;
    // In Jira Cloud v3 the response wraps the list in `projects`
    const projects = (respObj.projects as J[]) ?? (respObj as unknown as J[]);
    const first = projects?.[0];
    if (first && first.key) {
      console.log(`[setup] Falling back to existing project: ${first.key} (id=${first.id})`);
      return { key: String(first.key), id: Number(first.id) };
    }
    console.warn(`[setup] Project list returned no projects`, JSON.stringify(respObj).slice(0, 200));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`[setup] Could not list projects: ${msg}`);
  }

  throw new Error("No project available — ATLS not found and no fallback project exists");
}

// ---------------------------------------------------------------------------
// Ensure a component exists on a project; returns its ID
// ---------------------------------------------------------------------------

async function ensureComponent(projectKey: string, name: string, meta: J): Promise<number | undefined> {
  // Jira Cloud v3 /project/{key}/meta returns:
  // { projectKey, projectName, projectId (number), issueTypes: [{ name, id, ... }] }
  // Components are not in the meta — we need to query them separately or
  // just create them (Jira will return 400 if they already exist, which we
  // catch and log as non-fatal).
  try {
    // Try to create; if it already exists, Jira returns 400 with a
    // "Component X already exists" error — we catch that and try to
    // read it back.
    const created = await jiraPost<J>(route`/rest/api/3/component`, {
      name,
      projectId: meta.projectId as number,
    });
    const id = (created.id as number) ?? undefined;
    console.log(`[setup] Created component "${name}" (id=${id})`);
    return id;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("already exists") || msg.includes("Component")) {
      // Component already exists — we can't easily get its ID without
      // listing all components. For the demo, this is fine: the id is
      // only needed to assign it to issues, which we do by name lookup
      // on the issue creation side (Jira accepts component IDs).
      // We'll use a fallback of 0 to indicate "not assigned".
      console.log(`[setup] Component "${name}" already exists (ID not captured)`);
      return undefined;
    }
    console.warn(`[setup] Component "${name}" creation failed:`, msg);
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Ensure an issue exists (by summary search); creates it if not
// ---------------------------------------------------------------------------

async function ensureIssue(
  projectKey: string,
  summary: string,
  fields: J
): Promise<string> {
  // Step 1: Search for an existing issue with this summary
  try {
    const jql = `summary ~ "${summary}" AND project = ${projectKey}`;
    const search = await jiraGet<J>(
      route`/rest/api/3/search?jql=${jql}&fields=key,summary&maxResults=1`
    );
    const issues = (search.issues as J[]) ?? [];
    if (issues.length > 0) {
      const key = String((issues[0] as J).key ?? "");
      console.log(`[setup] Issue exists: ${key} — ${summary}`);
      return key;
    }
  } catch {
    // search failed, fall through to create
  }

  // Step 2: Create the issue
  const body: J = {
    project: { key: projectKey },
    issuetype: { name: String(fields.issuetype) },
    summary,
    description: String(fields.description),
    labels: (fields.labels as string[]) ?? [],
  };
  if (Array.isArray(fields.components) && fields.components.length > 0) {
    body.components = fields.components;
  }
  const created = await jiraPost<J>(route`/rest/api/3/issue`, body);
  const key = String(created.key ?? "");
  console.log(`[setup] Created issue: ${key} — ${summary}`);
  return key;
}

// ---------------------------------------------------------------------------
// Set Epic Name (customfield_10014) on a ticket
// ---------------------------------------------------------------------------

async function setEpicName(ticketKey: string, epicName: string): Promise<void> {
  try {
    await jiraPut<J>(route`/rest/api/3/issue/${ticketKey}`, {
      fields: { customfield_10014: epicName },
    });
    console.log(`[setup] Epic name set: ${ticketKey} → "${epicName}"`);
  } catch (e) {
    console.warn(
      `[setup] Epic name set failed (non-fatal):`,
      e instanceof Error ? e.message : e
    );
  }
}

// ---------------------------------------------------------------------------
// Add an issue link (blocked-by) between two tickets
// ---------------------------------------------------------------------------

async function ensureIssueLink(
  fromKey: string,
  toKey: string,
  type: string = "is blocked by"
): Promise<void> {
  // Check existing links on fromKey
  let links: J[] = [];
  try {
    const issue = await jiraGet<J>(route`/rest/api/3/issue/${fromKey}?fields=issuelinks`);
    links = (((issue.fields as J)?.issuelinks as J[]) ?? []) as J[];
  } catch {
    // couldn't fetch, proceed to create
  }

  const already = links.some((l) => {
    const t = String((l.type as J)?.name ?? "");
    const inward = String((l.inwardIssue as J)?.key ?? "");
    const outward = String((l.outwardIssue as J)?.key ?? "");
    return (t === type && inward === toKey) || (t === type && outward === toKey);
  });
  if (already) {
    console.log(`[setup] Link exists: ${fromKey} → ${toKey} (${type})`);
    return;
  }

  try {
    // Jira issue link type IDs vary; use the name-based lookup via search.
    // For "is blocked by" the standard type name is "is blocked by".
    await jiraPost<J>(route`/rest/api/3/issueLink`, {
      type,
      outwardIssueKey: fromKey,
      inwardIssueKey: toKey,
    });
    console.log(`[setup] Linked: ${fromKey} → ${toKey} (${type})`);
  } catch (e) {
    console.warn(
      `[setup] Issue link failed (non-fatal):`,
      e instanceof Error ? e.message : e
    );
  }
}

// ---------------------------------------------------------------------------
// Main handler — receives the Forge webtrigger event
// ---------------------------------------------------------------------------

export async function setup(event: unknown): Promise<Record<string, unknown>> {
  const log: string[] = [];
  const step = (msg: string) => {
    log.push(msg);
    console.log(msg);
  };

  step("[setup] Starting demo data setup");

  // 1. Project
  const project = await ensureProject();
  step(`Project: ${project.key} (id=${project.id})`);
  const pk = project.key; // shorthand for project key used below

  // 2. Components
  const meta = await jiraGet<J>(route`/rest/api/3/project/${pk}/meta`);
  const compFrontend = await ensureComponent(pk, "Frontend", meta);
  const compApi = await ensureComponent(pk, "API", meta);
  const compTesting = await ensureComponent(pk, "Testing", meta);
  step(`Components: Frontend=${compFrontend}, API=${compApi}, Testing=${compTesting}`);

  // 3. Issues
  const EPIC_NAME = "Implement Customer Portal CSV export";

  const epicKey = await ensureIssue(pk, EPIC_NAME, {
    issuetype: "Epic",
    description:
      "Users need to export their customer data as a CSV file. " +
      "This epic covers the full feature: UI button, API endpoint, " +
      "and test coverage.",
    labels: ["atlas-demo", "epic"],
  });

  const apiTicketKey = await ensureIssue(
    pk,
    "Add CSV export API endpoint (/api/export.csv)",
    {
      issuetype: "Standard",
      description:
        "Create a GET /api/export.csv endpoint that streams customer records as CSV. " +
        "Must support filtering by date range (start_date, end_date query params) " +
        "and return Content-Type: text/csv with a proper Content-Disposition header. " +
        "The endpoint should cap results at 100 000 rows and stream response chunks. " +
        "Blocked by the UI work for the 'Export CSV' button in the portal.",
      labels: ["atlas-demo", "api"],
      components: compApi ? [compApi] : [],
    }
  );

  const bugTicketKey = await ensureIssue(
    pk,
    "Fix login page crash on Safari 15 (CVE-2026-1234)",
    {
      issuetype: "Bug",
      description:
        "Users on Safari 15 report a JS crash: TypeError: null is not iterable " +
        "when the auth token expires and they submit the login form. " +
        "This is a customer-reported priority bug affecting ~5% of traffic. " +
        "Reproduction: Safari 15 → let token expire → click 'Submit Login' → crash. " +
        "Expected: show 'Session expired, please log in again' message. " +
        "Actual: unhandled TypeError, white screen.",
      labels: ["atlas-demo", "bug", "security"],
      components: compFrontend ? [compFrontend] : [],
    }
  );

  // 4. Wire up TWG topology
  // a. Set epic name on the API ticket (epic link in Jira Cloud)
  await setEpicName(apiTicketKey, EPIC_NAME);

  // b. Bug ticket is blocked by API ticket
  await ensureIssueLink(bugTicketKey, apiTicketKey, "is blocked by");

  step(`Epic:       ${epicKey}`);
  step(`API ticket: ${apiTicketKey}`);
  step(`Bug ticket: ${bugTicketKey}`);
  step("[setup] Demo data setup complete");

  return {
    ok: true,
    projectKey: pk,
    issues: {
      epic: epicKey,
      apiTicket: apiTicketKey,
      bugTicket: bugTicketKey,
    },
    components: ["Frontend", "API", "Testing"],
    epics: [EPIC_NAME],
    log,
  };
}