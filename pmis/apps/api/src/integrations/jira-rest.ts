/**
 * Complete Jira Cloud/Data Center REST API v3 translation + push executor
 * (items 260-265). Pure translation and an injected transport: the caller
 * (ExternalIntegrationsService) owns the sealed secret, the pinned-https
 * SSRF guard and persistence, so this module never sees a credential and
 * never opens a socket itself. One engine: the manual push, the scheduled
 * sync and create-from-local all execute through executeJiraPush.
 */
export type Json = Record<string, unknown>;
export type JiraCall = (
  method: string, path: string, data?: Json,
  opts?: { headers?: Record<string, string>; body?: Buffer },
) => Promise<{ status: number; json: Json }>;

export interface JiraProjectConfig {
  project_key: string;
  issue_type_map?: Record<string, string>;
  status_map?: Record<string, string>;
  field_mapping?: Record<string, string>;
  direction?: string;
  conflict_policy?: string;
}

const ok = (s: number): boolean => s >= 200 && s < 300;

/**
 * One Jira child list (comments/worklogs) paginated to the end: startAt
 * advances by the page actually returned and the loop follows `total`, with
 * no fixed cap — a 100-row first page never hides the rest from dedupe.
 */
export async function jiraPagedList(
  call: JiraCall, path: string, key: string, pageSize = 100,
): Promise<{ ok: boolean; status: number; items: unknown[] }> {
  const items: unknown[] = [];
  let startAt = 0;
  for (;;) {
    const sep = path.includes('?') ? '&' : '?';
    const r = await call('GET', `${path}${sep}startAt=${startAt}&maxResults=${pageSize}`);
    if (!ok(r.status)) return { ok: false, status: r.status, items };
    const page = arr(r.json[key]);
    items.push(...page);
    const total = typeof r.json.total === 'number' ? r.json.total : items.length;
    startAt += page.length;
    if (!page.length || startAt >= total) return { ok: true, status: r.status, items };
  }
}
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Every configured Jira project: the multi-project list when present, else
 *  the single legacy project_key. Per-project maps merge over the globals. */
export function jiraProjects(config: Json): JiraProjectConfig[] {
  const globalMaps = {
    issue_type_map: obj(config.issue_type_map) as Record<string, string>,
    status_map: obj(config.status_map) as Record<string, string>,
    field_mapping: obj(config.field_mapping) as Record<string, string>,
  };
  const listed = arr(config.projects).map((p) => obj(p))
    .filter((p) => str(p.project_key))
    .map((p): JiraProjectConfig => ({
      project_key: str(p.project_key),
      issue_type_map: { ...globalMaps.issue_type_map, ...(obj(p.issue_type_map) as Record<string, string>) },
      status_map: { ...globalMaps.status_map, ...(obj(p.status_map) as Record<string, string>) },
      field_mapping: { ...globalMaps.field_mapping, ...(obj(p.field_mapping) as Record<string, string>) },
      ...(str(p.direction) ? { direction: str(p.direction) } : {}),
      ...(str(p.conflict_policy) ? { conflict_policy: str(p.conflict_policy) } : {}),
    }));
  for (const key of arr(config.project_keys).map((k) => str(k)).filter(Boolean)) {
    if (!listed.some((pr) => pr.project_key === key)) listed.push({ project_key: key, ...globalMaps });
  }
  if (listed.length) return listed;
  const key = str(config.project_key);
  return key ? [{ project_key: key, ...globalMaps }] : [];
}

export function jiraProjectFor(config: Json, projectKey?: string): JiraProjectConfig | undefined {
  const projects = jiraProjects(config);
  return projects.find((p) => p.project_key === projectKey) ?? projects[0];
}

/** Server-only first-activation backfill state, stored in the Jira config
 *  under `_jira_backfill` and never returned by the settings doors:
 *  { base_url, projects: { OPS: { completed_at, total } } }. A project with
 *  no completed entry for the current base URL has never been fully pulled,
 *  so its first sync pass after activation pulls the whole project (no
 *  updated-window, no per-run cap); later passes use the window. Changing
 *  the base URL or deleting the connection resets it, so a new instance or
 *  a newly added project backfills in full exactly once. */
export const JIRA_BACKFILL_KEY = '_jira_backfill';

export interface JiraBackfillEntry { completed_at: string; total: number }

export function jiraBackfillDone(
  config: Json, baseUrl: string,
): Record<string, JiraBackfillEntry> {
  const state = obj(config[JIRA_BACKFILL_KEY]);
  if (str(state.base_url) !== baseUrl.trim().replace(/\/+$/, '')) return {};
  const out: Record<string, JiraBackfillEntry> = {};
  for (const [key, raw] of Object.entries(obj(state.projects))) {
    const entry = obj(raw);
    if (str(entry.completed_at)) {
      out[key] = { completed_at: str(entry.completed_at), total: Number(entry.total) || 0 };
    }
  }
  return out;
}

/** Projects whose first full backfill is still owed (inbound-capable only). */
export function jiraBackfillPending(config: Json, baseUrl: string): string[] {
  const done = jiraBackfillDone(config, baseUrl);
  return jiraProjects(config)
    .filter((pr) => pr.direction !== 'outbound' && !done[pr.project_key])
    .map((pr) => pr.project_key);
}

export const JIRA_PULL_STATE_KEY = '_jira_pull_state';

/**
 * The pull watermark for one project: the start instant of the last pull
 * that drained every page, stored server-only under `_jira_pull_state` for
 * this base URL. Null means no drained pull is recorded for this instance,
 * so the next pass owes a full pull (first activation, a changed base URL,
 * or a connection that predates the watermark and may have dropped issues
 * under the old now-relative window).
 */
export function jiraPullWatermark(config: Json, baseUrl: string, projectKey: string): string | null {
  const state = obj(config[JIRA_PULL_STATE_KEY]);
  if (str(state.base_url) !== baseUrl.trim().replace(/\/+$/, '')) return null;
  const entry = obj(obj(state.projects)[projectKey]);
  const watermark = str(entry.watermark);
  return watermark && Number.isFinite(Date.parse(watermark)) ? watermark : null;
}

/**
 * How far back (minutes) the next pull must look: from the watermark minus
 * the configured overlap window, expressed relative to now for the JQL
 * `updated >= -Nm` form. Downtime longer than the window therefore widens
 * the lookback instead of dropping everything updated while the system was
 * down. Null when a full pull is owed (no watermark).
 */
export function jiraPullLookbackMinutes(
  config: Json, baseUrl: string, projectKey: string, windowMinutes: number, nowMs: number,
): number | null {
  const watermark = jiraPullWatermark(config, baseUrl, projectKey);
  if (!watermark) return null;
  const ageMinutes = Math.ceil((nowMs - Date.parse(watermark)) / 60_000);
  return Math.max(windowMinutes, ageMinutes + windowMinutes);
}

export interface JiraSearchCursor {
  mode?: 'cloud' | 'dc';
  startAt?: number;
  nextPageToken?: string;
}

export interface JiraSearchPage {
  status: number;
  issues: Json[];
  /** Data Center total; undefined on Cloud (token pagination has no total). */
  total?: number;
  next: JiraSearchCursor | null;
}

/**
 * One search page on either Jira flavour: Cloud's /search/jql with
 * nextPageToken (the old /search is removed there), falling back to Data
 * Center's /search with startAt/total when /search/jql is not served
 * (404/405/410 on the first page). The returned cursor carries the mode so
 * a pass never mixes pagination styles mid-project.
 */
export async function jiraSearchPage(
  call: JiraCall, jql: string, fields: string, pageSize: number,
  cursor: JiraSearchCursor = {},
): Promise<JiraSearchPage> {
  if (cursor.mode !== 'dc') {
    const token = cursor.nextPageToken
      ? `&nextPageToken=${encodeURIComponent(cursor.nextPageToken)}` : '';
    const r = await call('GET',
      `/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&maxResults=${pageSize}`
      + `&fields=${encodeURIComponent(fields)}${token}`);
    if (ok(r.status)) {
      const issues = arr(r.json.issues).map(obj);
      const nextToken = str(r.json.nextPageToken);
      const isLast = r.json.isLast === true || !nextToken || !issues.length;
      return {
        status: r.status, issues,
        next: isLast ? null : { mode: 'cloud', nextPageToken: nextToken },
      };
    }
    if (cursor.nextPageToken || ![404, 405, 410].includes(r.status)) {
      return { status: r.status, issues: [], next: null };
    }
  }
  const startAt = cursor.startAt ?? 0;
  const r = await call('GET',
    `/rest/api/3/search?jql=${encodeURIComponent(jql)}&startAt=${startAt}`
    + `&maxResults=${pageSize}&fields=${encodeURIComponent(fields)}`);
  if (!ok(r.status)) return { status: r.status, issues: [], next: null };
  const issues = arr(r.json.issues).map(obj);
  const total = typeof r.json.total === 'number' ? r.json.total : startAt + issues.length;
  const nextStart = startAt + issues.length;
  return {
    status: r.status, issues, total,
    next: issues.length && nextStart < total ? { mode: 'dc', startAt: nextStart } : null,
  };
}

/** Plain text (or an already-ADF value) to Atlassian Document Format. */
export function textToAdf(text: string): Json {
  const paragraphs = text.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  return {
    type: 'doc', version: 1,
    content: (paragraphs.length ? paragraphs : ['']).map((block) => ({
      type: 'paragraph',
      content: block.split('\n').flatMap((line, i) => [
        ...(i ? [{ type: 'hardBreak' }] : []),
        ...(line ? [{ type: 'text', text: line }] : []),
      ]),
    })),
  };
}

export function adfToText(node: unknown): string {
  if (typeof node === 'string') return node;
  const n = obj(node);
  if (n.type === 'text') return str(n.text);
  if (n.type === 'hardBreak') return '\n';
  if (n.type === 'mention') return str(obj(n.attrs).text) || str(obj(n.attrs).displayName);
  if (n.type === 'emoji') return str(obj(n.attrs).shortName);
  if (n.type === 'inlineCard' || n.type === 'blockCard') return str(obj(n.attrs).url);
  if (n.type === 'rule') return '\n---\n';
  const inner = arr(n.content).map(adfToText).join('');
  return ['paragraph', 'heading', 'listItem', 'blockquote', 'tableRow', 'codeBlock'].includes(str(n.type))
    ? `${inner}\n` : inner;
}

/** Deterministic short hash so two local ids that sanitize to the same label
 *  text can never share an idempotency label (create dedupe collision). */
export function jiraIdempotencyLabel(idem: string): string {
  let h1 = 0x811c9dc5; let h2 = 0x01000193;
  for (let i = 0; i < idem.length; i += 1) {
    h1 = Math.imul(h1 ^ idem.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 + idem.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  const clean = idem.replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 80);
  return `sync-${clean}-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

const adf = (v: unknown): Json | undefined => {
  if (typeof v === 'string' && v.trim()) return textToAdf(v);
  const o = obj(v);
  return o.type === 'doc' ? o : undefined;
};

/** Field-mapping value shaping. Mapping syntax: local_field ->
 *  "customfield_10001" or "customfield_10001:number|boolean|user|option|array|date|adf".
 *  A bare Jira field id (customfield_N or a standard name) passes through. */
function mappedValue(spec: string, value: unknown): { field: string; value: unknown } | null {
  const [field, kind] = spec.split(':');
  if (!field || !/^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(field)) return null;
  if (value === undefined || value === null || value === '') return null;
  switch (kind) {
    case 'number': { const n = Number(value); return Number.isFinite(n) ? { field, value: n } : null; }
    case 'boolean': return { field, value: value === true || value === 'true' || value === 1 };
    case 'user': return str(value) ? { field, value: { accountId: str(value) } } : null;
    case 'option': return str(value) ? { field, value: { value: str(value) } } : null;
    case 'array': return { field, value: arr(value).length ? arr(value) : [value] };
    case 'date': { const d = str(value).slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(d) ? { field, value: d } : null; }
    case 'adf': { const d = adf(value); return d ? { field, value: d } : null; }
    default: return { field, value };
  }
}

const names = (v: unknown): { name: string }[] =>
  arr(v).map((x) => (typeof x === 'string' ? x : str(obj(x).name))).filter(Boolean)
    .map((name) => ({ name }));

/** Full create/update fields from a local payload. Only present values are
 *  sent on update, so a partial local change never blanks Jira fields;
 *  an explicit null in the payload clears assignee/due date/parent. */
export function buildJiraFields(
  payload: Json, config: Json, projectKey: string, issueType: string, creating: boolean,
): Json {
  const project = jiraProjectFor(config, projectKey);
  const fields: Json = {};
  if (creating) {
    fields.project = { key: projectKey };
    fields.issuetype = { name: issueType || 'Task' };
  }
  const summary = str(payload.summary) || str(payload.title) || str(payload.name);
  if (summary) fields.summary = summary.slice(0, 255);
  const description = adf(payload.description ?? payload.body ?? payload.notes);
  if (description) fields.description = description;
  const assignee = str(payload.assignee_account_id) || str(obj(payload.assignee).accountId);
  if (assignee) fields.assignee = { accountId: assignee };
  else if (payload.assignee_account_id === null || payload.assignee === null) fields.assignee = null;
  const reporter = str(payload.reporter_account_id);
  if (reporter) fields.reporter = { accountId: reporter };
  const priority = str(payload.priority);
  if (priority) fields.priority = { name: priority };
  else if (payload.priority === null && !creating) fields.priority = null;
  const labels = arr(payload.labels).map((l) => str(l).replace(/\s+/g, '-')).filter(Boolean);
  if (labels.length || (Array.isArray(payload.labels) && !creating)) fields.labels = labels;
  const components = names(payload.components);
  if (components.length) fields.components = components;
  const versions = names(payload.fix_versions ?? payload.versions);
  if (versions.length) fields.fixVersions = versions;
  const affects = names(payload.affects_versions);
  if (affects.length) fields.versions = affects;
  const due = str(payload.due_date) || str(payload.duedate);
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) fields.duedate = due;
  else if (payload.due_date === null) fields.duedate = null;
  const parent = str(payload.parent_key) || str(payload.epic_key) || str(obj(payload.parent).key);
  if (parent) fields.parent = { key: parent };
  else if ((payload.parent_key === null || payload.parent === null) && !creating) fields.parent = null;
  const environment = adf(payload.environment);
  if (environment) fields.environment = environment;
  const estimate = Number(payload.original_estimate_seconds);
  if (Number.isFinite(estimate) && estimate > 0) {
    fields.timetracking = { originalEstimate: `${Math.round(estimate / 60)}m` };
  }
  // Idempotency label: a retried create finds the issue it already made.
  const idem = str(payload.idempotency_key);
  if (creating && idem) {
    fields.labels = [...new Set([...(arr(fields.labels) as string[]), jiraIdempotencyLabel(idem)])];
  }
  for (const [local, spec] of Object.entries(project?.field_mapping ?? {})) {
    const mapped = mappedValue(spec, payload[local]);
    if (mapped) fields[mapped.field] = mapped.value;
  }
  // Explicit custom fields already keyed by Jira field id pass through.
  for (const [k, v] of Object.entries(obj(payload.custom_fields))) {
    if (/^customfield_\d+$/.test(k) && v !== undefined) fields[k] = v;
  }
  return fields;
}

export interface JiraPushInput {
  entity_type: string;
  local_id: string;
  external_id?: string;
  external_key?: string;
  project_key?: string;
  issue_type?: string;
  status?: string;
  payload: Json;
}

export interface JiraPushResult {
  error: string | null;
  external_id: string;
  external_key: string;
  created: boolean;
  applied: string[];
}

/**
 * One complete outbound push: create (idempotent by label search, so a
 * retry or a partial failure never duplicates the issue) or update, then
 * transition (a missing matching transition is a visible failure, never a
 * silent success), comments, worklogs, issue links, attachments and
 * delete/archive when the payload asks for them. The returned external
 * id/key is what the caller persists on the link, including on partial
 * failure, so the next attempt updates instead of re-creating.
 */
export async function executeJiraPush(
  call: JiraCall, config: Json, input: JiraPushInput,
): Promise<JiraPushResult> {
  const payload = input.payload ?? {};
  const project = jiraProjectFor(config, input.project_key || str(payload.project_key));
  const projectKey = project?.project_key ?? '';
  const applied: string[] = [];
  let key = str(input.external_key) || (/^[A-Z][A-Z0-9_]*-\d+$/.test(str(input.external_id)) ? str(input.external_id) : '');
  let id = key ? '' : str(input.external_id);
  let created = false;
  const fail = (error: string): JiraPushResult =>
    ({ error, external_id: id, external_key: key, created, applied });
  try {
    if (!projectKey) return fail('Jira project is not configured');
    const issueType = str(input.issue_type) || str(payload.issue_type)
      || project?.issue_type_map?.[input.entity_type] || 'Task';
    if (!key && !id) {
      const idem = str(payload.idempotency_key) || `${input.entity_type}:${input.local_id}`;
      const label = jiraIdempotencyLabel(idem);
      const jql = `project = ${projectKey} AND labels = "${label}"`;
      const found = await jiraSearchPage(call, jql, 'key', 1);
      if (!ok(found.status)) return fail(`Jira idempotency search answered ${found.status}`);
      const existing = obj(found.issues[0]);
      if (str(existing.key)) {
        key = str(existing.key); id = str(existing.id); applied.push('create-deduped');
      } else {
        const fields = buildJiraFields({ ...payload, idempotency_key: idem }, config, projectKey, issueType, true);
        if (!fields.summary) fields.summary = `${input.entity_type} ${input.local_id}`;
        const made = await call('POST', '/rest/api/3/issue', { fields });
        if (!ok(made.status)) return fail(`Jira create answered ${made.status}`);
        key = str(made.json.key); id = str(made.json.id); created = true; applied.push('create');
        if (!key) return fail('Jira create returned no issue key');
      }
    }
    const issueRef = encodeURIComponent(key || id);
    if (!created) {
      const fields = buildJiraFields(payload, config, projectKey, issueType, false);
      if (Object.keys(fields).length) {
        const updated = await call('PUT', `/rest/api/3/issue/${issueRef}`, { fields });
        if (!ok(updated.status)) return fail(`Jira update answered ${updated.status}`);
        applied.push('update');
      }
    }
    // Delete / archive (Jira REST v3: DELETE issue, PUT archive where the
    // instance supports it; an unsupported archive answers visibly).
    if (payload.deleted === true || payload.delete === true) {
      const sub = payload.delete_subtasks === true ? '?deleteSubtasks=true' : '';
      const gone = await call('DELETE', `/rest/api/3/issue/${issueRef}${sub}`);
      if (!ok(gone.status)) return fail(`Jira delete answered ${gone.status}`);
      applied.push('delete');
      return { error: null, external_id: id, external_key: key, created, applied };
    }
    if (payload.archived === true || payload.archive === true) {
      const archived = await call('PUT', '/rest/api/3/issue/archive',
        { issueIdsOrKeys: [key || id] });
      if (!ok(archived.status)) return fail(`Jira archive answered ${archived.status}`);
      applied.push('archive');
    }
    const wanted = str(input.status) || str(payload.status);
    if (wanted) {
      // Already in the wanted status is success, not a missing transition:
      // Jira offers no self-transition, so without this check every retry
      // of a synced issue failed visibly forever.
      const currentIssue = await call('GET', `/rest/api/3/issue/${issueRef}?fields=status`);
      if (!ok(currentIssue.status)) return fail(`Jira issue status answered ${currentIssue.status}`);
      const currentStatus = str(obj(obj(currentIssue.json.fields).status).name);
      if (currentStatus.toLowerCase() === wanted.toLowerCase()) {
        applied.push('transition-current');
      } else {
      const list = await call('GET', `/rest/api/3/issue/${issueRef}/transitions`);
      if (!ok(list.status)) return fail(`Jira transitions answered ${list.status}`);
      const transitions = arr(list.json.transitions).map(obj);
      const match = transitions.find((tr) =>
        str(obj(tr.to).name).toLowerCase() === wanted.toLowerCase()
        || str(tr.name).toLowerCase() === wanted.toLowerCase());
      if (!match) {
        const current = transitions.map((tr) => str(obj(tr.to).name)).filter(Boolean).join(', ');
        return fail(`no Jira transition to "${wanted}" for ${key || id}`
          + (current ? ` (available: ${current})` : ' (no transitions available)'));
      }
      const moved = await call('POST', `/rest/api/3/issue/${issueRef}/transitions`,
        { transition: { id: match.id } });
      if (!ok(moved.status)) return fail(`Jira transition answered ${moved.status}`);
      applied.push('transition');
      }
    }
    // Retry dedupe: a partial failure after a comment/worklog/link/attachment
    // landed must not duplicate it on the next attempt. Existing children are
    // read once per kind and matched by content, never by position.
    const existingTexts = new Set<string>();
    if (arr(payload.comments).some((r) => !obj(r).external_id && !obj(r).id)) {
      const got = await jiraPagedList(call, `/rest/api/3/issue/${issueRef}/comment`, 'comments');
      if (!got.ok) return fail(`Jira comments answered ${got.status}`);
      for (const c of got.items) existingTexts.add(adfToText(obj(c).body).trim());
    }
    for (const raw of arr(payload.comments)) {
      const comment = obj(raw);
      const body = adf(comment.body ?? comment.text);
      if (!body || comment.external_id || comment.id) continue; // already mirrored
      const text = adfToText(body).trim();
      if (existingTexts.has(text)) { applied.push('comment-deduped'); continue; }
      const made = await call('POST', `/rest/api/3/issue/${issueRef}/comment`, { body });
      if (!ok(made.status)) return fail(`Jira comment answered ${made.status}`);
      existingTexts.add(text);
      applied.push('comment');
    }
    const existingLogs = new Set<string>();
    if (arr(payload.worklogs).some((r) => !obj(r).external_id && !obj(r).id)) {
      const got = await jiraPagedList(call, `/rest/api/3/issue/${issueRef}/worklog`, 'worklogs');
      if (!got.ok) return fail(`Jira worklogs answered ${got.status}`);
      for (const w of got.items) {
        const log = obj(w);
        existingLogs.add(`${Math.round(Number(log.timeSpentSeconds) || 0)}|${str(log.started).slice(0, 16)}|${adfToText(log.comment).trim()}`);
      }
    }
    for (const raw of arr(payload.worklogs)) {
      const log = obj(raw);
      const seconds = Number(log.time_spent_seconds ?? log.timeSpentSeconds);
      if (!Number.isFinite(seconds) || seconds <= 0 || log.external_id || log.id) continue;
      const startedRaw = str(log.started);
      // Jira wants yyyy-MM-dd'T'HH:mm:ss.SSSZ; an ISO Z instant is converted.
      const started = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?Z$/.test(startedRaw)
        ? `${startedRaw.replace(/Z$/, '').replace(/(\.\d{3})\d*$/, '$1')}${startedRaw.includes('.') ? '' : '.000'}+0000`
        : startedRaw;
      const dedupeKey = `${Math.round(seconds)}|${started.slice(0, 16)}|${adfToText(adf(log.comment)).trim()}`;
      if (existingLogs.has(dedupeKey)) { applied.push('worklog-deduped'); continue; }
      const made = await call('POST', `/rest/api/3/issue/${issueRef}/worklog`, {
        timeSpentSeconds: Math.round(seconds),
        ...(started ? { started } : {}),
        ...(adf(log.comment) ? { comment: adf(log.comment) } : {}),
      });
      if (!ok(made.status)) return fail(`Jira worklog answered ${made.status}`);
      existingLogs.add(dedupeKey);
      applied.push('worklog');
    }
    const existingLinks = new Set<string>();
    if (arr(payload.issue_links).length) {
      const got = await call('GET', `/rest/api/3/issue/${issueRef}?fields=issuelinks`);
      if (!ok(got.status)) return fail(`Jira issue links answered ${got.status}`);
      for (const l of arr(obj(got.json.fields).issuelinks)) {
        const link = obj(l);
        existingLinks.add(`${str(obj(link.type).name)}|${str(obj(link.inwardIssue).key)}|${str(obj(link.outwardIssue).key)}`);
      }
    }
    for (const raw of arr(payload.issue_links)) {
      const link = obj(raw);
      const outward = str(link.outward_key) || str(obj(link.outwardIssue).key);
      const inward = str(link.inward_key) || str(obj(link.inwardIssue).key);
      const type = str(link.type) || str(obj(link.type).name) || 'Relates';
      if (!outward && !inward) continue;
      if ((inward || key) === (outward || key)) continue; // never link an issue to itself
      const dedupeKey = `${type}|${inward || key}|${outward || key}`;
      const reverseKey = `${type}|${outward || key}|${inward || key}`;
      if (existingLinks.has(dedupeKey) || existingLinks.has(reverseKey)) {
        applied.push('issue-link-deduped'); continue;
      }
      const made = await call('POST', '/rest/api/3/issueLink', {
        type: { name: type },
        inwardIssue: { key: inward || key },
        outwardIssue: { key: outward || key },
      });
      if (!ok(made.status)) return fail(`Jira issue link answered ${made.status}`);
      existingLinks.add(dedupeKey);
      applied.push('issue-link');
    }
    const existingFiles = new Set<string>();
    if (arr(payload.attachments).some((r) => !obj(r).external_id && !obj(r).id)) {
      const got = await call('GET', `/rest/api/3/issue/${issueRef}?fields=attachment`);
      if (!ok(got.status)) return fail(`Jira attachments answered ${got.status}`);
      for (const a of arr(obj(got.json.fields).attachment)) {
        const file = obj(a);
        existingFiles.add(`${str(file.filename)}|${Number(file.size) || 0}`);
      }
    }
    for (const raw of arr(payload.attachments)) {
      const file = obj(raw);
      const content = str(file.content_base64).replace(/\s+/g, '');
      const filename = str(file.filename).split(/[\\/]/).pop()?.replace(/["\r\n]/g, '') ?? '';
      if (!content || !filename || file.external_id || file.id) continue;
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content)) return fail(`Jira attachment ${filename} is not valid base64`);
      const byteLength = Math.floor((content.length * 3) / 4);
      if (byteLength > 25 * 1024 * 1024) return fail(`Jira attachment ${filename} exceeds 25 MB`);
      if (existingFiles.has(`${filename}|${byteLength}`) || existingFiles.has(`${filename}|${Buffer.from(content, 'base64').length}`)) {
        applied.push('attachment-deduped'); continue;
      }
      const boundary = `----jira-sync-${Date.now().toString(36)}`;
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n`
          + `Content-Type: ${/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/.test(str(file.mime_type)) ? str(file.mime_type) : 'application/octet-stream'}\r\n\r\n`),
        Buffer.from(content, 'base64'),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const made = await call('POST', `/rest/api/3/issue/${issueRef}/attachments`, undefined, {
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'X-Atlassian-Token': 'no-check' },
        body,
      });
      if (!ok(made.status)) return fail(`Jira attachment answered ${made.status}`);
      existingFiles.add(`${filename}|${Buffer.from(content, 'base64').length}`);
      applied.push('attachment');
    }
    return { error: null, external_id: id, external_key: key, created, applied };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Jira request failed');
  }
}

/** Semantic inbound shape: everything the local entity needs, mapped back
 *  through status/field maps, comments/worklogs/links/attachments included. */
export function parseJiraIssue(issue: Json, config: Json): Json {
  const fields = obj(issue.fields);
  const projectKey = str(obj(fields.project).key)
    || str(issue.key).split('-')[0] || '';
  const project = jiraProjectFor(config, projectKey);
  const status = str(obj(fields.status).name);
  const statusMap = project?.status_map ?? {};
  const localStatus = Object.entries(statusMap).find(([, v]) => v === status)?.[0] ?? status;
  const out: Json = {
    external_id: str(issue.id) || str(issue.key),
    external_key: str(issue.key),
    project_key: projectKey,
    issue_type: str(obj(fields.issuetype).name),
    status, local_status: localStatus,
    summary: str(fields.summary), title: str(fields.summary),
    description: adfToText(fields.description).trim(),
    assignee: str(obj(fields.assignee).displayName) || null,
    assignee_account_id: str(obj(fields.assignee).accountId) || null,
    reporter_account_id: str(obj(fields.reporter).accountId) || null,
    priority: str(obj(fields.priority).name) || null,
    labels: arr(fields.labels).map((l) => str(l)).filter(Boolean),
    components: names(fields.components).map((c) => c.name),
    fix_versions: names(fields.fixVersions).map((c) => c.name),
    affects_versions: names(fields.versions).map((c) => c.name),
    due_date: str(fields.duedate) || null,
    parent_key: str(obj(fields.parent).key) || null,
    updated: str(fields.updated) || null,
    created: str(fields.created) || null,
    comments: arr(obj(fields.comment).comments).map((raw) => {
      const c = obj(raw);
      return {
        id: str(c.id), external_id: str(c.id),
        author: str(obj(c.author).displayName) || null,
        body: adfToText(c.body).trim(), created: str(c.created) || null,
        updated: str(c.updated) || null,
      };
    }),
    worklogs: arr(obj(fields.worklog).worklogs).map((raw) => {
      const w = obj(raw);
      return {
        id: str(w.id), external_id: str(w.id),
        author: str(obj(w.author).displayName) || null,
        time_spent_seconds: Number(w.timeSpentSeconds) || 0,
        started: str(w.started) || null,
        comment: adfToText(w.comment).trim() || null,
      };
    }),
    issue_links: arr(fields.issuelinks).map((raw) => {
      const l = obj(raw);
      return {
        id: str(l.id), external_id: str(l.id),
        type: str(obj(l.type).name) || null,
        inward_key: str(obj(l.inwardIssue).key) || null,
        outward_key: str(obj(l.outwardIssue).key) || null,
      };
    }),
    attachments: arr(fields.attachment).map((raw) => {
      const a = obj(raw);
      return {
        id: str(a.id), external_id: str(a.id), filename: str(a.filename),
        size: Number(a.size) || 0, mime_type: str(a.mimeType) || null,
        content_url: str(a.content) || null, created: str(a.created) || null,
      };
    }),
  };
  for (const [local, spec] of Object.entries(project?.field_mapping ?? {})) {
    const [field, kind] = spec.split(':');
    if (!field || fields[field] === undefined || fields[field] === null) continue;
    const v = fields[field];
    // Reverse the outbound shaping so the local value round-trips typed.
    if (kind === 'user') out[local] = str(obj(v).accountId) || null;
    else if (kind === 'option') out[local] = str(obj(v).value) || str(v) || null;
    else if (kind === 'number') out[local] = Number.isFinite(Number(v)) ? Number(v) : null;
    else if (kind === 'boolean') out[local] = v === true || v === 'true';
    else if (kind === 'adf') out[local] = adfToText(v).trim();
    else if (kind === 'date') out[local] = str(v).slice(0, 10) || null;
    else if (kind === 'array') out[local] = arr(v).map((x) => (typeof x === 'string' ? x : str(obj(x).value) || str(obj(x).name) || x));
    else out[local] = v;
  }
  return out;
}

/** Fields requested on every pull page (full semantic read, item 263). */
/** Pull field list for one project: the standard set plus every mapped
 *  custom field, so a mapped value is never silently absent inbound. */
export function jiraPullFields(config: Json, projectKey?: string): string {
  const project = jiraProjectFor(config, projectKey);
  const custom = Object.values(project?.field_mapping ?? {})
    .map((spec) => spec.split(':')[0] ?? '').filter((f) => /^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(f));
  return [...new Set([...JIRA_PULL_FIELDS.split(','), ...custom])].join(',');
}

export const JIRA_PULL_FIELDS = [
  'summary', 'description', 'issuetype', 'status', 'assignee', 'reporter',
  'priority', 'labels', 'components', 'fixVersions', 'versions', 'duedate',
  'parent', 'project', 'created', 'updated', 'comment', 'worklog',
  'issuelinks', 'attachment', 'timetracking',
].join(',');


/**
 * Complete inbound enrichment: the search/webhook payload embeds only the
 * first page of comments and worklogs (fields.comment / fields.worklog
 * carry total + a truncated list), so everything past that page was lost.
 * When the embedded total exceeds the embedded list (or no total is given
 * for a non-empty list), fetch every page through jiraPagedList and
 * replace the embedded list with the complete one, deduped by id. A failed
 * page throws: the caller must not apply a partial issue.
 */
export async function enrichJiraIssue(call: JiraCall, issue: Json): Promise<Json> {
  const fields = obj(issue.fields);
  const ref = encodeURIComponent(str(issue.key) || str(issue.id));
  if (!ref) return issue;
  const complete = async (kind: 'comment' | 'worklog', listKey: string): Promise<unknown[] | null> => {
    const embedded = obj(fields[kind]);
    const list = arr(embedded[listKey]);
    const total = typeof embedded.total === 'number' ? embedded.total : null;
    if (total !== null && total <= list.length) return null;
    if (total === null && !list.length) return null;
    const page = await jiraPagedList(call, `/rest/api/3/issue/${ref}/${kind}`, listKey, 100);
    if (!page.ok) throw new Error(`Jira ${kind} pages answered ${page.status} for ${str(issue.key)}`);
    const seen = new Set<string>();
    return page.items.filter((raw) => {
      const id = str(obj(raw).id);
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  };
  const comments = await complete('comment', 'comments');
  const worklogs = await complete('worklog', 'worklogs');
  if (!comments && !worklogs) return issue;
  return {
    ...issue,
    fields: {
      ...fields,
      ...(comments ? { comment: { ...obj(fields.comment), total: comments.length, comments } } : {}),
      ...(worklogs ? { worklog: { ...obj(fields.worklog), total: worklogs.length, worklogs } } : {}),
    },
  };
}
