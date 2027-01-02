const stripTrailingSlashes = (s: string): string => { let e = s.length; while (e > 0 && s[e - 1] === '/') e -= 1; return s.slice(0, e); };
/** FT-42 (0.15.7230): the Jira REST read and the one shape the mirror stores. Pure functions, no I/O, so the tests need no network. */

export interface JiraIssue {
  issue_key: string;
  project_key: string;
  summary: string;
  status: string;
  assignee: string | null;
  jira_updated_at: string;
}

/** The search URL of one fetch. The base URL comes from the environment (never the database); only https is allowed. */
export function jiraSearchUrl(baseUrl: string, projectKey: string, maxItems: number): string | null {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const path = stripTrailingSlashes(u.pathname);
  const jql = `project=${projectKey} ORDER BY updated DESC`;
  return `https://${u.host}${path}/rest/api/3/search?jql=${encodeURIComponent(jql)}&maxResults=${maxItems}&fields=summary,status,assignee,updated`;
}

/** The Basic header of the Jira REST read. */
export function jiraAuthHeader(email: string, token: string): string {
  return `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`;
}

/** One Jira search page to the mirror rows. Anything not an issue with a key and a summary is skipped. */
export function parseJiraSearch(j: unknown, projectKey: string): JiraIssue[] {
  if (typeof j !== "object" || j === null) return [];
  const issues = (j as { issues?: unknown }).issues;
  if (!Array.isArray(issues)) return [];
  const out: JiraIssue[] = [];
  for (const it of issues) {
    if (typeof it !== "object" || it === null) continue;
    const key = (it as { key?: unknown }).key;
    const fields = (it as { fields?: unknown }).fields;
    if (typeof key !== "string" || key === "" || typeof fields !== "object" || fields === null) continue;
    const f = fields as { summary?: unknown; status?: { name?: unknown }; assignee?: { displayName?: unknown } | null; updated?: unknown };
    if (typeof f.summary !== "string" || f.summary === "" || typeof f.updated !== "string" || f.updated === "") continue;
    out.push({
      issue_key: key.slice(0, 40),
      project_key: projectKey,
      summary: f.summary.slice(0, 500),
      status: (typeof f.status?.name === "string" ? f.status.name : "").slice(0, 100) || "unknown",
      assignee: typeof f.assignee?.displayName === "string" ? f.assignee.displayName.slice(0, 200) : null,
      jira_updated_at: f.updated,
    });
  }
  return out;
}
