import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, API, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';

/** FT-42 (migration 9625): Jira issue-type/status mapping and the scheduled sync tick that consumes
 * direction, conflict_policy and sync_interval_minutes. The tick is due with no runs; a run-now pass
 * records its counts; the conflict policy decides a stale inbound webhook. */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const SECRET = 'test-integration-secret-0123456789';
const TAG = `${Date.now()}`;
const reason = 'jira sync test';

function signedPost(path: string, payload: Record<string, unknown>, secret: string | null = SECRET, delivery?: string) {
  const raw = JSON.stringify(payload);
  const req = request(app.getHttpServer()).post(`${API}${path}`).set('Content-Type', 'application/json');
  if (secret !== null) req.set('X-Signature', createHmac('sha256', secret).update(raw).digest('hex'));
  if (delivery) req.set('X-Delivery-Id', delivery);
  return req.send(raw);
}

async function putJira(api: { call: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: Record<string, unknown> }> },
  config: Record<string, unknown>) {
  const r = await api.call('put', '/settings/integrations/external/jira',
    { enabled: true, config, secret: SECRET, reason });
  expect(r.status).toBe(200);
  return r;
}

const jiraConfig = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  base_url: 'https://127.0.0.1', project_key: 'OPS', direction: 'two_way', conflict_policy: 'manual',
  sync_interval_minutes: 60, issue_type_map: { task: 'Task', record: 'Story' },
  status_map: { open: 'To Do', done: 'Done' }, ...over,
});

describe('jira sync (9625)', () => {
  it('mapping fields save, round-trip, and reject an oversized map', async () => {
    const { api } = await adminApi(app, db);
    const saved = await putJira(api, jiraConfig());
    expect((saved.body.config as Record<string, unknown>).issue_type_map).toEqual({ task: 'Task', record: 'Story' });
    expect((saved.body.config as Record<string, unknown>).status_map).toEqual({ open: 'To Do', done: 'Done' });

    const list = await api.call('get', '/settings/integrations/external');
    const jira = (list.body.items as Record<string, unknown>[]).find((i) => i.kind === 'jira');
    expect((jira?.config as Record<string, unknown>).issue_type_map).toEqual({ task: 'Task', record: 'Story' });

    const tooMany: Record<string, string> = {};
    for (let i = 0; i < 51; i += 1) tooMany[`s${i}`] = 'To Do';
    expect((await api.call('put', '/settings/integrations/external/jira',
      { enabled: true, config: jiraConfig({ status_map: tooMany }), secret: SECRET, reason })).status).toBe(422);
    const tooLong: Record<string, string> = {};
    for (let i = 0; i < 7; i += 1) tooLong[`e${i}`] = 'Task';
    expect((await api.call('put', '/settings/integrations/external/jira',
      { enabled: true, config: jiraConfig({ issue_type_map: tooLong }), secret: SECRET, reason })).status).toBe(422);
  });

  it('the tick is due with no runs, and not due right after a pass', async () => {
    const { api } = await adminApi(app, db);
    await putJira(api, jiraConfig());
    const due = await db.query('SELECT jira_sync_tick_due() AS due');
    expect(due.rows[0].due).toBe(true);

    const run = await api.call('post', '/settings/integrations/external/jira/sync', { reason });
    expect(run.status).toBe(201);
    expect(run.body.status).toBe('ok');
    expect((run.body.counts as Record<string, number>).pull_error).toBe(1);
    expect((run.body.counts as Record<string, number>).pushed).toBe(0);

    const after = await db.query('SELECT jira_sync_tick_due() AS due');
    expect(after.rows[0].due).toBe(false);
  });

  it('run-now pushes a due link with the mapped values and lists the run', async () => {
    const { api } = await adminApi(app, db);
    await putJira(api, jiraConfig());
    const link = await api.call('post', '/settings/integrations/external/jira/sync/links', {
      entity_type: 'task', local_id: `task-${TAG}`, external_id: `10002-${TAG}`,
      external_key: `OPS-${TAG.slice(-4)}`, external_version: '1', payload: { status: 'done' }, reason,
    });
    expect(link.status).toBe(201);

    const run = await api.call('post', '/settings/integrations/external/jira/sync', { reason });
    expect(run.status).toBe(201);
    expect(run.body.status).toBe('ok');
    expect((run.body.counts as Record<string, number>).push_failed).toBe(1);
    const ev = await db.query(
      `SELECT payload FROM sync_events WHERE system = 'jira' AND direction = 'outbound' ORDER BY received_at DESC LIMIT 1`);
    expect(ev.rows[0].payload.issue_type).toBe('Task');
    expect(ev.rows[0].payload.status).toBe('Done');

    const runs = await api.call('get', '/settings/integrations/external/jira/sync/runs');
    expect(runs.status).toBe(200);
    expect(runs.body.interval_minutes).toBe(60);
    expect(runs.body.direction).toBe('two_way');
    expect(runs.body.conflict_policy).toBe('manual');
    const items = runs.body.runs as Record<string, unknown>[];
    expect(items.length).toBeGreaterThan(0);
    expect(items[0].status).toBe('ok');
    expect(items[0].trigger).toBe('manual');
  });

  it('direction inbound pushes nothing', async () => {
    const { api } = await adminApi(app, db);
    await putJira(api, jiraConfig({ direction: 'inbound' }));
    const run = await api.call('post', '/settings/integrations/external/jira/sync', { reason });
    expect(run.status).toBe(201);
    expect((run.body.counts as Record<string, number>).pushed).toBe(0);
    expect((run.body.counts as Record<string, number>).push_failed).toBe(0);
    expect((run.body.counts as Record<string, number>).pull_error).toBe(1);
  });

  it('the conflict policy decides a stale inbound webhook', async () => {
    const { api } = await adminApi(app, db);
    await putJira(api, jiraConfig());
    const link = await api.call('post', '/settings/integrations/external/jira/sync/links', {
      entity_type: 'task', local_id: `task-${TAG}-c`, external_id: `10003-${TAG}`,
      external_key: `OPS-${TAG.slice(-4)}`, external_version: '1', reason,
    });
    expect(link.status).toBe(201);
    const linkRow = async () => (await db.query(
      `SELECT status::text AS status, external_version FROM sync_links WHERE id = $1`, [link.body.id])).rows[0];

    const applied = await signedPost('/integrations/sync/jira/webhook', {
      event_type: 'issue_updated', external_id: `10003-${TAG}`,
      external_version: '2', base_version: '1', payload: { status: 'In Progress' },
    }, SECRET, `del-${TAG}-c1`);
    expect(applied.body.status).toBe('processed');
    expect((await linkRow()).external_version).toBe('2');

    await putJira(api, jiraConfig({ conflict_policy: 'external_wins' }));
    const wins = await signedPost('/integrations/sync/jira/webhook', {
      event_type: 'issue_updated', external_id: `10003-${TAG}`,
      external_version: '3', base_version: '1', payload: { status: 'In Progress' },
    }, SECRET, `del-${TAG}-c2`);
    expect(wins.body.status).toBe('processed');
    expect((await linkRow()).external_version).toBe('3');
    expect((await linkRow()).status).toBe('synced');

    await putJira(api, jiraConfig({ conflict_policy: 'local_wins' }));
    const kept = await signedPost('/integrations/sync/jira/webhook', {
      event_type: 'issue_updated', external_id: `10003-${TAG}`,
      external_version: '4', base_version: '2', payload: { status: 'Done' },
    }, SECRET, `del-${TAG}-c3`);
    expect(kept.body.status).toBe('processed');
    expect((await linkRow()).external_version).toBe('3');

    await putJira(api, jiraConfig({ conflict_policy: 'manual' }));
    const conflict = await signedPost('/integrations/sync/jira/webhook', {
      event_type: 'issue_updated', external_id: `10003-${TAG}`,
      external_version: '5', base_version: '2', payload: { status: 'Done' },
    }, SECRET, `del-${TAG}-c4`);
    expect(conflict.body.status).toBe('conflict');
    expect((await linkRow()).status).toBe('conflict');
  });

  it('the import template is system-generated and the import verifies its identity', async () => {
    const { api } = await adminApi(app, db);
    await putJira(api, jiraConfig());
    const tpl = await api.call('get', '/settings/integrations/external/jira/import-template');
    expect(tpl.status).toBe(200);
    expect(tpl.body.template).toBe('jira-import');
    expect(tpl.body.version).toBe(1);
    const fields = tpl.body.fields as Record<string, unknown>[];
    expect(fields.find((f) => f.name === 'entity_type')?.required).toBe(true);
    expect(fields.find((f) => f.name === 'external_key')?.required).toBe(false);

    const wrong = await api.call('post', '/settings/integrations/external/jira/import',
      { template: 'other-template', version: 1, rows: [{ entity_type: 'task', local_id: 'x', external_id: 'y' }], reason });
    expect(wrong.status).toBe(422);

    const imported = await api.call('post', '/settings/integrations/external/jira/import', {
      template: tpl.body.template, version: tpl.body.version,
      rows: [
        { entity_type: 'task', local_id: `task-${TAG}-imp`, external_id: `10004-${TAG}`, external_key: 'OPS-IMP' },
        { entity_type: 'nope', local_id: 'x', external_id: 'y' },
        { entity_type: 'task', local_id: '', external_id: 'z' },
      ],
      reason,
    });
    expect(imported.status).toBe(201);
    expect(imported.body.imported).toBe(1);
    expect(imported.body.rejected).toBe(2);
    const errors = imported.body.errors as Record<string, unknown>[];
    expect(errors.map((e) => e.row)).toEqual([2, 3]);
    const links = await api.call('get', '/settings/integrations/external/jira/sync/links');
    expect((links.body.items as Record<string, unknown>[]).some((l) => l.external_id === `10004-${TAG}`)).toBe(true);
  });

  it('the connection test fails closed and deleting the connection wipes config and secret', async () => {
    const { api } = await adminApi(app, db);
    await putJira(api, jiraConfig());
    const test = await api.call('post', '/settings/integrations/external/jira/test', { reason });
    expect(test.status).toBe(200);
    expect(test.body.ok).toBe(false);
    expect(typeof test.body.error).toBe('string');
    expect(JSON.stringify(test.body)).not.toContain(SECRET);

    const deleted = await api.call('delete',
      `/settings/integrations/external/jira/connection?reason=${encodeURIComponent(reason)}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
    expect(deleted.body.enabled).toBe(false);
    expect(deleted.body.has_secret).toBe(false);
    expect(deleted.body.config).toEqual({});

    const list = await api.call('get', '/settings/integrations/external');
    const jira = (list.body.items as Record<string, unknown>[]).find((i) => i.kind === 'jira');
    expect(jira?.enabled).toBe(false);
    expect(jira?.has_secret).toBe(false);
    expect(jira?.config).toEqual({});
    expect((await api.call('post', '/settings/integrations/external/jira/sync', { reason })).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/external/jira/test', { reason })).status).toBe(422);
  });

  it('a viewer cannot run a sync or read the runs', async () => {
    const u = await makeUser(db, { assigned: false });
    await grantProfile(db, u.id, [['sites', 'view']]);
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
    const v = loggedIn(app, u);
    expect((await v.call('post', '/settings/integrations/external/jira/sync', { reason })).status).toBe(403);
    expect((await v.call('get', '/settings/integrations/external/jira/sync/runs')).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/jira/test', { reason })).status).toBe(403);
    expect((await v.call('get', '/settings/integrations/external/jira/import-template')).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/jira/import',
      { template: 'jira-import', version: 1, rows: [{ entity_type: 'task', local_id: 'x', external_id: 'y' }], reason })).status).toBe(403);
    expect((await v.call('delete',
      `/settings/integrations/external/jira/connection?reason=${encodeURIComponent(reason)}`)).status).toBe(403);
  });
});
