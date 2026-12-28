import { describe, expect, it } from 'vitest';
import {
  adfToText, buildJiraFields, executeJiraPush, jiraBackfillDone, jiraBackfillPending,
  jiraIdempotencyLabel, jiraProjects, jiraPullFields, jiraPullLookbackMinutes,
  jiraPullWatermark, jiraSearchPage, parseJiraIssue,
  type JiraCall,
} from '../src/integrations/jira-rest';

const config = {
  project_key: 'OPS',
  projects: [{ project_key: 'OPS' }, { project_key: 'NET', field_mapping: { site_code: 'customfield_10010' } }],
  field_mapping: { severity: 'customfield_10001', effort: 'customfield_10002:number', owner: 'customfield_10003:user' },
  status_map: { open: 'To Do' },
};

describe('jira complete REST (260-265)', () => {
  it('builds full create fields: ADF, assignee, priority, labels, components, versions, due, parent, custom', () => {
    const f = buildJiraFields({
      summary: 'Fix site', description: 'Line one\nLine two', assignee_account_id: 'acc-1',
      priority: 'High', labels: ['urgent'], components: ['RAN'], fix_versions: ['1.0'],
      due_date: '2026-12-31', parent_key: 'OPS-1', severity: 'Major', effort: '5', owner: 'acc-2',
    }, config, 'OPS', 'Task', true);
    expect(f.project).toEqual({ key: 'OPS' });
    expect(f.issuetype).toEqual({ name: 'Task' });
    expect((f.description as { type: string }).type).toBe('doc');
    expect(adfToText(f.description)).toContain('Line two');
    expect(f.assignee).toEqual({ accountId: 'acc-1' });
    expect(f.priority).toEqual({ name: 'High' });
    expect(f.labels).toEqual(['urgent']);
    expect(f.components).toEqual([{ name: 'RAN' }]);
    expect(f.fixVersions).toEqual([{ name: '1.0' }]);
    expect(f.duedate).toBe('2026-12-31');
    expect(f.parent).toEqual({ key: 'OPS-1' });
    expect(f.customfield_10001).toBe('Major');
    expect(f.customfield_10002).toBe(5);
    expect(f.customfield_10003).toEqual({ accountId: 'acc-2' });
  });

  it('parses a full inbound issue semantically', () => {
    const p = parseJiraIssue({
      id: '10001', key: 'OPS-9',
      fields: {
        summary: 'S', issuetype: { name: 'Task' }, status: { name: 'To Do' },
        assignee: { accountId: 'a1', displayName: 'A' }, priority: { name: 'High' },
        labels: ['x'], components: [{ name: 'RAN' }], fixVersions: [{ name: '1.0' }],
        duedate: '2026-12-31', parent: { key: 'OPS-1' }, updated: '2026-12-27T00:00:00.000+0000',
        description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }] },
        comment: { comments: [{ id: 'c1', body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'note' }] }] } }] },
        worklog: { worklogs: [{ id: 'w1', timeSpentSeconds: 3600 }] },
        issuelinks: [{ id: 'l1', type: { name: 'Blocks' }, outwardIssue: { key: 'OPS-2' } }],
        attachment: [{ id: 'at1', filename: 'a.pdf', size: 10 }],
        customfield_10001: 'Major',
      },
    }, config);
    expect(p.local_status).toBe('open');
    expect(p.description).toBe('hello');
    expect(p.comments).toHaveLength(1);
    expect(p.worklogs).toHaveLength(1);
    expect(p.issue_links).toHaveLength(1);
    expect(p.attachments).toHaveLength(1);
    expect(p.severity).toBe('Major');
  });

  it('fails visibly when no transition matches, and creates idempotently by search label', async () => {
    const calls: string[] = [];
    const call: JiraCall = async (method, path) => {
      calls.push(`${method} ${path}`);
      if (path.includes('/search')) return { status: 200, json: { issues: [{ id: '7', key: 'OPS-7' }] } };
      if (path.includes('/transitions') && method === 'GET') return { status: 200, json: { transitions: [{ id: '1', name: 'Start', to: { name: 'In Progress' } }] } };
      return { status: 204, json: {} };
    };
    const r = await executeJiraPush(call, config, {
      entity_type: 'task', local_id: 't1', external_id: '', external_key: '',
      payload: { summary: 'S', status: 'Done', idempotency_key: 'task:t1' },
    });
    expect(r.error).toContain('no Jira transition');
    expect(r.external_key).toBe('OPS-7');
    expect(calls.some((c) => c.startsWith('POST /rest/api/3/issue '))).toBe(false);
  });

  it('supports multiple projects', () => {
    expect(jiraProjects(config).map((p) => p.project_key)).toEqual(['OPS', 'NET']);
  });

  it('reads project_keys and merges per-project maps over the globals', () => {
    const projects = jiraProjects({
      project_keys: ['OPS', 'NET'],
      status_map: { open: 'To Do' },
      field_mapping: { severity: 'customfield_10001' },
      projects: [{ project_key: 'NET', status_map: { open: 'Backlog' },
        field_mapping: { site_code: 'customfield_10010:date' }, direction: 'inbound' }],
    });
    expect(projects.map((p) => p.project_key)).toEqual(['NET', 'OPS']);
    expect(projects[0]?.status_map?.open).toBe('Backlog');
    expect(projects[0]?.field_mapping?.severity).toBe('customfield_10001');
    expect(projects[0]?.direction).toBe('inbound');
    const f = buildJiraFields({ summary: 'S', site_code: '2026-12-31' },
      { projects: [{ project_key: 'NET', field_mapping: { site_code: 'customfield_10010:date' } }] },
      'NET', 'Task', true);
    expect(f.customfield_10010).toBe('2026-12-31');
  });
  it('treats already-in-status as success and dedupes a retried comment', async () => {
    const calls: string[] = [];
    const call: JiraCall = async (method, path) => {
      calls.push(`${method} ${path}`);
      if (path.includes('fields=status')) {
        return { status: 200, json: { fields: { status: { name: 'Done' } } } };
      }
      if (path.includes('/comment') && method === 'GET') {
        return { status: 200, json: { comments: [{ id: 'c1', body: {
          type: 'doc', version: 1,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'note' }] }],
        } }] } };
      }
      return { status: 204, json: {} };
    };
    const r = await executeJiraPush(call, config, {
      entity_type: 'task', local_id: 't2', external_id: '10002', external_key: 'OPS-2',
      payload: { summary: 'S', status: 'Done', comments: [{ body: 'note' }] },
    });
    expect(r.error).toBeNull();
    expect(r.applied).toContain('transition-current');
    expect(r.applied).toContain('comment-deduped');
    expect(calls.some((c) => c.includes('/transitions'))).toBe(false);
    expect(calls.some((c) => c.startsWith('POST') && c.includes('/comment'))).toBe(false);
  });

  it('archives through the bulk endpoint and hashes idempotency labels', async () => {
    const calls: { method: string; path: string; data?: unknown }[] = [];
    const call: JiraCall = async (method, path, data) => {
      calls.push({ method, path, data });
      return { status: 204, json: {} };
    };
    const r = await executeJiraPush(call, config, {
      entity_type: 'task', local_id: 't3', external_id: '10003', external_key: 'OPS-3',
      payload: { archived: true },
    });
    expect(r.error).toBeNull();
    expect(calls.some((c) => c.method === 'PUT' && c.path === '/rest/api/3/issue/archive')).toBe(true);
    expect(jiraIdempotencyLabel('task:a/b')).not.toBe(jiraIdempotencyLabel('task:a-b'));
    expect(jiraIdempotencyLabel('task:a/b')).toBe(jiraIdempotencyLabel('task:a/b'));
  });

  it('round-trips typed field mapping and requests mapped pull fields', () => {
    const cfg = { projects: [{ project_key: 'OPS', field_mapping: {
      effort: 'customfield_10002:number', owner: 'customfield_10003:user',
      sev: 'customfield_10004:option', when: 'customfield_10005:date',
    } }] };
    const p = parseJiraIssue({ id: '1', key: 'OPS-1', fields: {
      summary: 'S', customfield_10002: '5', customfield_10003: { accountId: 'a9' },
      customfield_10004: { value: 'Major' }, customfield_10005: '2026-12-31T00:00:00.000+0000',
    } }, cfg);
    expect(p.effort).toBe(5);
    expect(p.owner).toBe('a9');
    expect(p.sev).toBe('Major');
    expect(p.when).toBe('2026-12-31');
    expect(jiraPullFields(cfg, 'OPS')).toContain('customfield_10003');
  });

  it('owes a full first-activation backfill per project until marked done for this base URL', () => {
    const base = 'https://jira.example.com';
    const cfg = { projects: [{ project_key: 'OPS' }, { project_key: 'NET', direction: 'outbound' }] };
    expect(jiraBackfillPending(cfg, base)).toEqual(['OPS']);
    const done = { ...cfg, _jira_backfill: { base_url: base,
      projects: { OPS: { completed_at: '2026-12-27T00:00:00.000Z', total: 1234 } } } };
    expect(jiraBackfillPending(done, base)).toEqual([]);
    expect(jiraBackfillDone(done, base).OPS?.total).toBe(1234);
    // A different Jira instance owes the full backfill again.
    expect(jiraBackfillPending(done, 'https://other.example.com')).toEqual(['OPS']);
    // A newly added project backfills even when the others are done.
    const added = { ...done, projects: [{ project_key: 'OPS' }, { project_key: 'SEC' }] };
    expect(jiraBackfillPending(added, base)).toEqual(['SEC']);
  });

  it('anchors the pull lookback on the watermark, so downtime and the cap cannot drop issues', () => {
    const base = 'https://jira.example.com';
    const now = Date.parse('2026-12-27T12:00:00.000Z');
    // No watermark for this instance: a full pull is owed (null lookback).
    expect(jiraPullWatermark({}, base, 'OPS')).toBeNull();
    expect(jiraPullLookbackMinutes({}, base, 'OPS', 120, now)).toBeNull();
    const cfg = { _jira_pull_state: { base_url: base, projects: {
      OPS: { watermark: '2026-12-27T11:00:00.000Z' } } } };
    expect(jiraPullWatermark(cfg, base, 'OPS')).toBe('2026-12-27T11:00:00.000Z');
    // One hour old + 120m overlap = 180m lookback, not 120m from now.
    expect(jiraPullLookbackMinutes(cfg, base, 'OPS', 120, now)).toBe(180);
    // Three days down: the lookback widens past the window instead of
    // dropping everything updated during the downtime.
    const later = now + 3 * 24 * 60 * 60_000;
    expect(jiraPullLookbackMinutes(cfg, base, 'OPS', 120, later)).toBe(3 * 24 * 60 + 180);
    // Another instance / another project owes a full pull again.
    expect(jiraPullLookbackMinutes(cfg, 'https://other.example.com', 'OPS', 120, now)).toBeNull();
    expect(jiraPullLookbackMinutes(cfg, base, 'NET', 120, now)).toBeNull();
  });

  it('paginates Cloud search by nextPageToken and falls back to Data Center startAt', async () => {
    const cloud: JiraCall = async (_method, path) => (path.includes('nextPageToken=tok2')
      ? { status: 200, json: { issues: [{ id: '2', key: 'OPS-2' }], isLast: true } }
      : { status: 200, json: { issues: [{ id: '1', key: 'OPS-1' }], nextPageToken: 'tok2', isLast: false } });
    const first = await jiraSearchPage(cloud, 'project = OPS', 'summary', 100);
    expect(first.issues).toHaveLength(1);
    expect(first.next).toEqual({ mode: 'cloud', nextPageToken: 'tok2' });
    const second = await jiraSearchPage(cloud, 'project = OPS', 'summary', 100, first.next ?? {});
    expect(second.issues[0]?.key).toBe('OPS-2');
    expect(second.next).toBeNull();

    const dcPaths: string[] = [];
    const dc: JiraCall = async (_method, path) => {
      dcPaths.push(path);
      if (path.includes('/search/jql')) return { status: 404, json: {} };
      return { status: 200, json: { total: 3, issues: [{ id: '1', key: 'OPS-1' }] } };
    };
    const page = await jiraSearchPage(dc, 'project = OPS', 'summary', 1);
    expect(page.total).toBe(3);
    expect(page.next).toEqual({ mode: 'dc', startAt: 1 });
    expect(dcPaths[1]).toContain('/rest/api/3/search?');
    // A real Cloud failure is visible, never masked by the DC fallback.
    const denied: JiraCall = async () => ({ status: 403, json: {} });
    expect((await jiraSearchPage(denied, 'project = OPS', 'summary', 1)).status).toBe(403);
  });
});
