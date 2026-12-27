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
  const inner = arr(n.content).map(adfToText).join('');
  return ['paragraph', 'heading', 'listItem', 'blockquote'].includes(str(n.type))
    ? `${inner}\n` : inner;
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
    case 'boolean': return { field, value: value === true || value === 'true' };
    case 'user': return { field, value: { accountId: str(value) } };
    case 'option': return { field, value: { value: str(value) } };
    case 'array': return { field, value: arr(value).length ? arr(value) : [value] };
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
  const labels = arr(payload.labels).map((l) => str(l).replace(/\s+/g, '-')).filter(Boolean);
  if (labels.length) fields.labels = labels;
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
  const environment = adf(payload.environment);
  if (environment) fields.environment = environment;
  const estimate = Number(payload.original_estimate_seconds);
  if (Number.isFinite(estimate) && estimate > 0) {
    fields.timetracking = { originalEstimate: `${Math.round(estimate / 60)}m` };
  }
  // Idempotency label: a retried create finds the issue it already made.
  const idem = str(payload.idempotency_key);
  if (creating && idem) {
    const label = `sync-${idem.replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 120)}`;
    fields.labels = [...new Set([...(arr(fields.labels) as string[]), label])];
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

const ok = (s: number): boolean => s >= 200 && s < 300;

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
      const label = `sync-${idem.replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 120)}`;
      const jql = `project = ${projectKey} AND labels = "${label}"`;
      const found = await call('GET',
        `/rest/api/3/search?jql=${encodeURIComponent(jql)}&maxResults=1&fields=key`);
      if (!ok(found.status)) return fail(`Jira idempotency search answered ${found.status}`);
      const existing = obj(arr(found.json.issues)[0]);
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
      const archived = await call('PUT', `/rest/api/3/issue/${issueRef}/archive`);
      if (!ok(archived.status)) return fail(`Jira archive answered ${archived.status}`);
      applied.push('archive');
    }
    const wanted = str(input.status) || str(payload.status);
    if (wanted) {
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
    for (const raw of arr(payload.comments)) {
      const comment = obj(raw);
      const body = adf(comment.body ?? comment.text);
      if (!body || comment.external_id || comment.id) continue; // already mirrored
      const made = await call('POST', `/rest/api/3/issue/${issueRef}/comment`, { body });
      if (!ok(made.status)) return fail(`Jira comment answered ${made.status}`);
      applied.push('comment');
    }
    for (const raw of arr(payload.worklogs)) {
      const log = obj(raw);
      const seconds = Number(log.time_spent_seconds ?? log.timeSpentSeconds);
      if (!Number.isFinite(seconds) || seconds <= 0 || log.external_id || log.id) continue;
      const made = await call('POST', `/rest/api/3/issue/${issueRef}/worklog`, {
        timeSpentSeconds: Math.round(seconds),
        ...(str(log.started) ? { started: str(log.started) } : {}),
        ...(adf(log.comment) ? { comment: adf(log.comment) } : {}),
      });
      if (!ok(made.status)) return fail(`Jira worklog answered ${made.status}`);
      applied.push('worklog');
    }
    for (const raw of arr(payload.issue_links)) {
      const link = obj(raw);
      const outward = str(link.outward_key) || str(obj(link.outwardIssue).key);
      const inward = str(link.inward_key) || str(obj(link.inwardIssue).key);
      const type = str(link.type) || str(obj(link.type).name) || 'Relates';
      if (!outward && !inward) continue;
      const made = await call('POST', '/rest/api/3/issueLink', {
        type: { name: type },
        inwardIssue: { key: inward || key },
        outwardIssue: { key: outward || key },
      });
      if (!ok(made.status)) return fail(`Jira issue link answered ${made.status}`);
      applied.push('issue-link');
    }
    for (const raw of arr(payload.attachments)) {
      const file = obj(raw);
      const content = str(file.content_base64);
      const filename = str(file.filename).replace(/["\r\n]/g, '');
      if (!content || !filename || file.external_id || file.id) continue;
      const boundary = `----jira-sync-${Date.now().toString(36)}`;
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n`
          + `Content-Type: ${str(file.mime_type) || 'application/octet-stream'}\r\n\r\n`),
        Buffer.from(content, 'base64'),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const made = await call('POST', `/rest/api/3/issue/${issueRef}/attachments`, undefined, {
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'X-Atlassian-Token': 'no-check' },
        body,
      });
      if (!ok(made.status)) return fail(`Jira attachment answered ${made.status}`);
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
    const field = spec.split(':')[0] ?? '';
    if (field && fields[field] !== undefined) out[local] = fields[field];
  }
  return out;
}

/** Fields requested on every pull page (full semantic read, item 263). */
export const JIRA_PULL_FIELDS = [
  'summary', 'description', 'issuetype', 'status', 'assignee', 'reporter',
  'priority', 'labels', 'components', 'fixVersions', 'versions', 'duedate',
  'parent', 'project', 'created', 'updated', 'comment', 'worklog',
  'issuelinks', 'attachment', 'timetracking',
].join(',');

/** Exponential backoff with a cap, honouring a provider Retry-After. */
export function jiraRetryDelaySeconds(attempt: number, baseSeconds: number,
  maxSeconds: number, retryAfterSeconds?: number): number {
  if (retryAfterSeconds && retryAfterSeconds > 0) {
    return Math.min(retryAfterSeconds, Math.max(maxSeconds, retryAfterSeconds));
  }
  return Math.min(maxSeconds, baseSeconds * 2 ** Math.max(0, attempt - 1));
}
