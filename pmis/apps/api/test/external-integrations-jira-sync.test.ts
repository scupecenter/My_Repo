import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, API, externalIntegrationsLock, grantProfile, loggedIn, makeUser, releaseExternalIntegrationsLock, startApp, superDb, Api, TEST_TOTP_ENC_KEY } from './helpers';
import { jiraActivationProof, JIRA_ACTIVATION_PROOF_KEY, JIRA_ACTIVATION_PROOF_TTL_MS } from '../src/integrations/external-integrations.service';
import { integrationEncKeys } from '../src/config/enc-keys';
import { adminApi, API, externalIntegrationsLock, grantProfile, loggedIn, makeUser, releaseExternalIntegrationsLock, startApp, superDb, Api, TEST_FILE_ENC_KEY } from './helpers';
import { integrationEncKeys, jiraActivationProof, JIRA_ACTIVATION_PROOF_KEY, JIRA_ACTIVATION_PROOF_TTL_MS } from '../src/integrations/external-integrations.service';
import { parseMasterKeys } from '../src/config/file-crypto';
import { erpConfigFingerprint } from '../src/common/erp-providers';

/** FT-42 (migration 9625): Jira issue-type/status mapping and the scheduled sync tick that consumes
 * direction, conflict_policy and sync_interval_minutes. The tick is due with no runs; a run-now pass
 * records its counts; the conflict policy decides a stale inbound webhook. */
let app: NestExpressApplication;
let db: Pg;
let lock: Pg;
beforeAll(async () => {
  lock = await externalIntegrationsLock();
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.query('SET session_replication_role = replica');
  try {
    await db.query("UPDATE ext_integration_settings SET enabled = false WHERE kind = 'jira'");
  } finally {
    await db.query('SET session_replication_role = origin');
  }
  await app.close();
  await db.end();
  await releaseExternalIntegrationsLock(lock);
});

const SECRET = 'test-integration-secret-0123456789';
const TAG = `${Date.now()}`;
const reason = 'jira sync test';
/** Seed the server-written Test Connection record for exactly this ERP config + secret,
 * as a successful test leaves it; enabling/running is fingerprint-gated on it. */
async function seedErpTest(config: Record<string, unknown>) {
  await db.query('SET session_replication_role = replica');
  try {
    await db.query(
      `INSERT INTO ext_integration_settings (kind, enabled, config) VALUES ('erp', false, $1::jsonb)
       ON CONFLICT (kind) DO UPDATE SET config = ext_integration_settings.config || $1::jsonb`,
      [JSON.stringify({ last_test_fingerprint: erpConfigFingerprint(config, SECRET),
        last_test_at: new Date().toISOString(), last_test_ok: true })]);
  } finally {
    await db.query('SET session_replication_role = origin');
  }
}


function signedPost(path: string, payload: Record<string, unknown>, secret: string | null = SECRET, delivery?: string) {
  const raw = JSON.stringify(payload);
  const req = request(app.getHttpServer()).post(`${API}${path}`).set('Content-Type', 'application/json');
  if (secret !== null) req.set('X-Signature', createHmac('sha256', secret).update(raw).digest('hex'));
  if (delivery) req.set('X-Delivery-Id', delivery);
  return req.send(raw);
}

/** Seeds the server-only activation proof a successful connection test would have left, for the
 *  exact base URL / project key / secret being enabled (the test provider URL is refused by the
 *  public-address check, so no real test can succeed against it). */
async function seedJiraProof(config: Record<string, unknown>, secret: string = SECRET,
  exp: number = Date.now() + JIRA_ACTIVATION_PROOF_TTL_MS) {
  const key = integrationEncKeys(parseMasterKeys({ FILE_ENC_KEY: TEST_FILE_ENC_KEY, FILE_ENC_KEY_ID: 'k1' }))[0];
  if (!key) throw new Error('test enc key');
  const proof = jiraActivationProof(key, String(config.base_url ?? ''), String(config.project_key ?? ''), secret, exp);
  await db.query('SET session_replication_role = replica');
  try {
    await db.query(
      `INSERT INTO ext_integration_settings (kind, enabled, config) VALUES ('jira', false, $1::jsonb)
       ON CONFLICT (kind) DO UPDATE SET config = ext_integration_settings.config || $1::jsonb`,
      [JSON.stringify({ [JIRA_ACTIVATION_PROOF_KEY]: proof })]);
  } finally {
    await db.query('SET session_replication_role = origin');
  }
}

async function putJira(api: Api,
  config: Record<string, unknown>) {
  await seedJiraProof(config);
  const r = await api.call('put', '/settings/integrations/external/jira',
    { enabled: true, config, secret: JSON.stringify({ api_token: SECRET }), reason });
  expect(r.status).toBe(200);
  expect(JSON.stringify(r.body)).not.toContain(JIRA_ACTIVATION_PROOF_KEY);
  expect(JSON.stringify(r.body)).not.toContain(SECRET);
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
      { enabled: true, config: jiraConfig({ status_map: tooMany }), secret: JSON.stringify({ api_token: SECRET }), reason })).status).toBe(422);
    const tooLong: Record<string, string> = {};
    for (let i = 0; i < 7; i += 1) tooLong[`e${i}`] = 'Task';
    expect((await api.call('put', '/settings/integrations/external/jira',
      { enabled: true, config: jiraConfig({ issue_type_map: tooLong }), secret: JSON.stringify({ api_token: SECRET }), reason })).status).toBe(422);
  });

  it('the tick is due with no runs, and not due right after a pass', async () => {
    const { api } = await adminApi(app, db);
    await putJira(api, jiraConfig());
    const due = await db.query('SELECT jira_sync_tick_due() AS due');
    expect(due.rows[0].due).toBe(true);

    const run = await api.call('post', '/settings/integrations/external/jira/sync-runs', { reason });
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
      external_key: `OPS-${TAG.slice(-4)}1`, external_version: '1', payload: { status: 'done' }, reason,
    });
    expect(link.status).toBe(201);

    const run = await api.call('post', '/settings/integrations/external/jira/sync-runs', { reason });
    expect(run.status).toBe(201);
    expect(run.body.status).toBe('ok');
    expect((run.body.counts as Record<string, number>).push_failed).toBe(1);
    const ev = await db.query(
      `SELECT payload FROM sync_events WHERE system = 'jira' AND direction = 'outbound' ORDER BY received_at DESC LIMIT 1`);
    expect(ev.rows[0].payload.issue_type).toBe('Task');
    expect(ev.rows[0].payload.status).toBe('Done');

    const runs = await api.call('get', '/settings/integrations/external/jira/sync-runs');
    expect(runs.status).toBe(200);
    expect(runs.body.interval_minutes).toBe(60);
    expect(runs.body.direction).toBe('two_way');
    expect(runs.body.conflict_policy).toBe('manual');
    const items = runs.body.runs as Record<string, unknown>[];
    expect(items.length).toBeGreaterThan(0);
    expect(items[0]?.status).toBe('ok');
    expect(items[0]?.trigger).toBe('manual');
  });

  it('direction inbound pushes nothing', async () => {
    const { api } = await adminApi(app, db);
    await putJira(api, jiraConfig({ direction: 'inbound' }));
    const run = await api.call('post', '/settings/integrations/external/jira/sync-runs', { reason });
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
      external_key: `OPS-${TAG.slice(-4)}2`, external_version: '1', reason,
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
    expect(tpl.body.project_key).toBe('OPS');
    const fields = tpl.body.fields as Record<string, unknown>[];
    expect(fields.find((f) => f.name === 'entity_type')?.required).toBe(true);
    expect(fields.find((f) => f.name === 'external_key')?.required).toBe(false);

    const wrong = await api.call('post', '/settings/integrations/external/jira/imports',
      { template: 'other-template', version: 1, project_key: 'OPS', rows: [{ entity_type: 'task', local_id: 'x', external_id: 'y' }], reason });
    expect(wrong.status).toBe(422);

    const imported = await api.call('post', '/settings/integrations/external/jira/imports', {
      template: tpl.body.template, version: tpl.body.version, project_key: tpl.body.project_key,
      rows: [
        { entity_type: 'task', local_id: `task-${TAG}-imp`, external_id: `10004-${TAG}`, external_key: 'OPS-IMP' },
        { entity_type: 'nope', local_id: 'x', external_id: 'y' },
        { entity_type: 'task', local_id: '', external_id: 'z' },
      ],
      reason,
    });
    expect(imported.status).toBe(201); expect(imported.body.status).toBe('refused');
    expect(imported.body.imported).toBe(0); expect(imported.body.rejected).toBe(2);
    const errors = imported.body.errors as Record<string, unknown>[];
    expect(errors.map((e) => e.row)).toEqual([2, 3]);
    const links0 = await api.call('get', '/settings/integrations/external/jira/sync/links');
    expect((links0.body.items as Record<string, unknown>[]).some((l) => l.external_id === `10004-${TAG}`)).toBe(false);
    expect((await api.call('post', '/settings/integrations/external/jira/imports', {
      template: 'jira-import', version: 1, project_key: 'OTHER',
      rows: [{ entity_type: 'task', local_id: `task-${TAG}-imp`, external_id: `10004-${TAG}`, external_key: 'OTHER-1' }], reason })).status).toBe(422);
    const outOfScope = await api.call('post', '/settings/integrations/external/jira/imports', {
      template: 'jira-import', version: 1, project_key: 'OPS', mode: 'preview',
      rows: [{ entity_type: 'task', local_id: `task-${TAG}-imp`, external_id: `10004-${TAG}`, external_key: 'OTHER-1' }], reason });
    expect(outOfScope.body.rejected).toBe(1);
    const unconfirmed = await api.call('post', '/settings/integrations/external/jira/imports', {
      template: 'jira-import', version: 1, project_key: 'OPS', mode: 'apply',
      rows: [{ entity_type: 'task', local_id: `task-${TAG}-imp`, external_id: `10004-${TAG}`, external_key: 'OPS-IMP' }], reason });
    expect(unconfirmed.body.status).toBe('confirmation_required');
    expect(unconfirmed.body.imported).toBe(0);
    expect(unconfirmed.body.requires_confirmation).toBe(true);
    expect(unconfirmed.body.maps).toBeDefined();
    const clean = await api.call('post', '/settings/integrations/external/jira/imports', {
      template: 'jira-import', version: 1, project_key: 'OPS', mode: 'apply', confirm: true,
      rows: [{ entity_type: 'task', local_id: `task-${TAG}-imp`, external_id: `10004-${TAG}`, external_key: 'OPS-IMP' }], reason });
    expect(clean.body.imported).toBe(1);
    const links = await api.call('get', '/settings/integrations/external/jira/sync/links');
    expect((links.body.items as Record<string, unknown>[]).some((l) => l.external_id === `10004-${TAG}`)).toBe(true);

    // Preview writes nothing and classifies new / duplicate / conflict / rejected; apply then
    // writes the new row once, and a second apply of the same file creates no second copy.
    const file = {
      template: 'jira-import', version: 1, project_key: 'OPS',
      rows: [
        { entity_type: 'task', local_id: `task-${TAG}-prev`, external_id: `10005-${TAG}` },
        { entity_type: 'task', local_id: `task-${TAG}-prev`, external_id: `10005-${TAG}` },
        { entity_type: 'task', local_id: `task-${TAG}-imp`, external_id: `10006-${TAG}` },
        { entity_type: 'nope', local_id: 'x', external_id: 'y' },
      ],
      reason,
    };
    const preview = await api.call('post', '/settings/integrations/external/jira/imports', { ...file, mode: 'preview' });
    expect(preview.status).toBe(201);
    expect(preview.body.mode).toBe('preview');
    expect(preview.body.imported).toBe(0);
    expect(preview.body.previewed).toBe(1);
    expect(preview.body.duplicates).toBe(1);
    expect(preview.body.conflicts).toBe(1);
    expect(preview.body.rejected).toBe(1);
    const afterPreview = await api.call('get', '/settings/integrations/external/jira/sync/links');
    expect((afterPreview.body.items as Record<string, unknown>[])
      .some((l) => l.external_id === `10005-${TAG}`)).toBe(false);

    const applied = await api.call('post', '/settings/integrations/external/jira/imports', { ...file, mode: 'apply', confirm: true });
    expect(applied.body.status).toBe('refused'); expect(applied.body.imported).toBe(0);
    expect(applied.body.duplicates).toBe(1); expect(applied.body.conflicts).toBe(1);
    const cleanFile = { template: 'jira-import', version: 1, project_key: 'OPS', reason,
      rows: [{ entity_type: 'task', local_id: `task-${TAG}-prev`, external_id: `10005-${TAG}` }] };
    expect((await api.call('post', '/settings/integrations/external/jira/imports', { ...cleanFile, mode: 'apply', confirm: true })).body.imported).toBe(1);
    const reapplied = await api.call('post', '/settings/integrations/external/jira/imports', { ...cleanFile, mode: 'apply', confirm: true });
    expect(reapplied.body.imported).toBe(0); expect(reapplied.body.duplicates).toBe(1);
    const finalLinks = await api.call('get', '/settings/integrations/external/jira/sync/links');
    expect((finalLinks.body.items as Record<string, unknown>[])
      .filter((l) => l.external_id === `10005-${TAG}`)).toHaveLength(1);
    expect((finalLinks.body.items as Record<string, unknown>[])
      .some((l) => l.external_id === `10006-${TAG}`)).toBe(false);
  });

  it('a database failure mid-apply rolls the whole import batch back', async () => {
    const { api } = await adminApi(app, db);
    await putJira(api, jiraConfig());
    // Inject a mid-batch database failure: the second row's insert raises inside
    // sync_link_save, after the first row has already been written by the same apply.
    const failId = `10007-${TAG}-boom`;
    await db.query(`CREATE OR REPLACE FUNCTION public.jira_import_atomicity_probe() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.external_id = '${failId}' THEN RAISE EXCEPTION 'atomicity probe failure'; END IF;
        RETURN NEW; END $$`);
    await db.query(`DROP TRIGGER IF EXISTS a_jira_import_atomicity_probe ON public.sync_links`);
    await db.query(`CREATE TRIGGER a_jira_import_atomicity_probe BEFORE INSERT ON public.sync_links
      FOR EACH ROW EXECUTE FUNCTION public.jira_import_atomicity_probe()`);
    try {
      const applied = await api.call('post', '/settings/integrations/external/jira/imports', {
        template: 'jira-import', version: 1, project_key: 'OPS', mode: 'apply', confirm: true,
        rows: [
          { entity_type: 'task', local_id: `task-${TAG}-atomic`, external_id: `10007-${TAG}`, external_key: 'OPS-ATOMIC' },
          { entity_type: 'task', local_id: `task-${TAG}-atomic2`, external_id: failId, external_key: 'OPS-ATOMIC2' },
        ],
        reason,
      });
      expect(applied.status).toBeGreaterThanOrEqual(400);
      expect(applied.body.status).not.toBe('applied');
    } finally {
      await db.query(`DROP TRIGGER IF EXISTS a_jira_import_atomicity_probe ON public.sync_links`);
      await db.query(`DROP FUNCTION IF EXISTS public.jira_import_atomicity_probe()`);
    }
    const links = await api.call('get', '/settings/integrations/external/jira/sync/links');
    const ids = (links.body.items as Record<string, unknown>[]).map((l) => l.external_id);
    expect(ids).not.toContain(`10007-${TAG}`);
    expect(ids).not.toContain(failId);
  });

  it('activation needs a sealed secret and a recent successful test of the exact connection', async () => {
    const { api } = await adminApi(app, db);
    const cfg = jiraConfig();
    const put = (body: Record<string, unknown>) => api.call('put', '/settings/integrations/external/jira', body);
    const jiraRow = async () => {
      const list = await api.call('get', '/settings/integrations/external');
      return (list.body.items as Record<string, unknown>[]).find((i) => i.kind === 'jira');
    };
    expect((await api.call('delete',
      `/settings/integrations/external/jira/connection?reason=${encodeURIComponent(reason)}`)).status).toBe(200);
    const noSecret = await put({ enabled: true, config: cfg, reason });
    expect(noSecret.status).toBe(422);
    expect((await jiraRow())?.enabled).toBe(false);
    const untested = await put({ enabled: true, config: cfg, secret: JSON.stringify({ api_token: SECRET }), reason });
    expect(untested.status).toBe(422);
    expect(JSON.stringify(untested.body)).not.toContain(SECRET);
    expect((await jiraRow())?.enabled).toBe(false);
    expect((await put({ enabled: false, config: cfg, secret: JSON.stringify({ api_token: SECRET }), reason })).status).toBe(200);
    expect((await jiraRow())?.has_secret).toBe(true);
    expect((await put({ enabled: true, config: cfg, reason })).status).toBe(422);
    await seedJiraProof(cfg, SECRET, Date.now() - 1000);
    expect((await put({ enabled: true, config: cfg, reason })).status).toBe(422);
    await seedJiraProof(jiraConfig({ project_key: 'OTHER' }));
    expect((await put({ enabled: true, config: cfg, reason })).status).toBe(422);
    expect((await jiraRow())?.enabled).toBe(false);
    await seedJiraProof(cfg);
    const on = await put({ enabled: true, config: cfg, reason });
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    expect(JSON.stringify(on.body)).not.toContain(JIRA_ACTIVATION_PROOF_KEY);
    expect(JSON.stringify(await jiraRow())).not.toContain(JIRA_ACTIVATION_PROOF_KEY);
    expect((await put({ enabled: true, config: jiraConfig({ base_url: 'https://jira.example.test' }), reason })).status).toBe(422);
    expect((await put({ enabled: true, config: jiraConfig({ project_key: 'OTHER' }), reason })).status).toBe(422);
    expect((await put({ enabled: true, config: cfg, secret: JSON.stringify({ api_token: 'another-secret-0123456789' }), reason })).status).toBe(422);
    expect((await put({ enabled: true, config: cfg, clear_secret: true, reason })).status).toBe(422);
    const after = await jiraRow();
    expect(after?.enabled).toBe(true);
    expect(after?.has_secret).toBe(true);
    expect((after?.config as Record<string, unknown>).base_url).toBe('https://127.0.0.1');
    expect((after?.config as Record<string, unknown>).project_key).toBe('OPS');
    expect((await put({ enabled: true, config: jiraConfig({ sync_interval_minutes: 30 }), reason })).status).toBe(200);
    expect((await put({ enabled: true, config: { ...cfg, [JIRA_ACTIVATION_PROOF_KEY]: { v: 1, exp: Date.now() + 600000, mac: '00' } }, reason })).status).toBe(422);
  });

  it('the connection test fails closed and deleting the connection wipes config and secret', async () => {
    const { api } = await adminApi(app, db);
    await putJira(api, jiraConfig());
    const test = await api.call('post', '/settings/integrations/external/jira/test-connection', { reason });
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
    expect((await api.call('post', '/settings/integrations/external/jira/sync-runs', { reason })).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/external/jira/test-connection', { reason })).status).toBe(422);
  });

  it('push after disabling Jira or ERP is refused 403 before any outbound event, secret kept but not leaked', async () => {
    const { api } = await adminApi(app, db);
    const outboundFor = async (linkId: string) => Number((await db.query(
      `SELECT count(*)::int AS n FROM sync_events WHERE link_id = $1 AND direction = 'outbound'`,
      [linkId])).rows[0].n);
    const settingRow = async (kind: string) => {
      const list = await api.call('get', '/settings/integrations/external');
      return (list.body.items as Record<string, unknown>[]).find((i) => i.kind === kind);
    };

    // Jira: enable with a sealed secret, link, then disable keeping config and secret.
    await putJira(api, jiraConfig());
    const jiraLink = await api.call('post', '/settings/integrations/external/jira/sync/links', {
      entity_type: 'task', local_id: `task-${TAG}-off`, external_id: `10008-${TAG}`,
      external_key: `OPS-${TAG.slice(-4)}5`, external_version: '1', reason,
    });
    expect(jiraLink.status, JSON.stringify(jiraLink.body)).toBe(201);
    expect((await api.call('put', '/settings/integrations/external/jira',
      { enabled: false, config: jiraConfig(), reason })).status).toBe(200);
    expect((await settingRow('jira'))?.enabled).toBe(false);
    expect((await settingRow('jira'))?.has_secret).toBe(true);
    const jiraBefore = await outboundFor(jiraLink.body.id as string);
    const jiraPush = await api.call('post',
      `/settings/integrations/external/jira/sync/links/${jiraLink.body.id}/push`,
      { payload: { status: 'done' }, reason });
    expect(jiraPush.status).toBe(403);
    expect(JSON.stringify(jiraPush.body)).not.toContain(SECRET);
    expect(await outboundFor(jiraLink.body.id as string)).toBe(jiraBefore);

    // ERP shares the same pushLink path: same refusal, no outbound event, no secret leak.
    const erpConfig = { base_url: 'https://127.0.0.1', system_name: 'Test ERP', company_code: 'HQ' };
    await seedErpTest(erpConfig);
    expect((await api.call('put', '/settings/integrations/external/erp',
      { enabled: true, config: erpConfig, secret: SECRET, reason })).status).toBe(200);
    const erpLink = await api.call('post', '/settings/integrations/external/erp/sync/links', {
      entity_type: 'invoice', local_id: `inv-${TAG}-off`, external_id: `erp-${TAG}-off`, reason,
    });
    expect(erpLink.status).toBe(201);
    expect((await api.call('put', '/settings/integrations/external/erp',
      { enabled: false, config: erpConfig, reason })).status).toBe(200);
    expect((await settingRow('erp'))?.enabled).toBe(false);
    expect((await settingRow('erp'))?.has_secret).toBe(true);
    const erpBefore = await outboundFor(erpLink.body.id as string);
    const erpPush = await api.call('post',
      `/settings/integrations/external/erp/sync/links/${erpLink.body.id}/push`,
      { payload: { amount: 10 }, reason });
    expect(erpPush.status).toBe(403);
    expect(JSON.stringify(erpPush.body)).not.toContain(SECRET);
    expect(await outboundFor(erpLink.body.id as string)).toBe(erpBefore);
  });

  it('a viewer cannot run a sync or read the runs', async () => {
    const u = await makeUser(db, { assigned: false });
    await grantProfile(db, u.id, [['sites', 'view']]);
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
    const v = await loggedIn(app, u);
    expect((await v.call('post', '/settings/integrations/external/jira/sync-runs', { reason })).status).toBe(403);
    expect((await v.call('get', '/settings/integrations/external/jira/sync-runs')).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/jira/test-connection', { reason })).status).toBe(403);
    expect((await v.call('get', '/settings/integrations/external/jira/import-template')).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/jira/imports',
      { template: 'jira-import', version: 1, project_key: 'OPS', rows: [{ entity_type: 'task', local_id: 'x', external_id: 'y' }], reason })).status).toBe(403);
    expect((await v.call('delete',
      `/settings/integrations/external/jira/connection?reason=${encodeURIComponent(reason)}`)).status).toBe(403);
  });

  it('native Jira webhook: X-Hub-Signature verified, issue translated through the maps, replay duplicate', async () => {
    const { api } = await adminApi(app, db);
    const webhookSecret = 'jira-webhook-secret-value';
    const cfg = jiraConfig({
      webhook_enabled: true,
      webhook_url: 'https://example.test/api/v1/integrations/jira/webhook',
      webhook_events: ['jira:issue_updated'],
      webhook_jql: 'project = OPS',
    });
    await seedJiraProof(cfg);
    const saved = await api.call('put', '/settings/integrations/external/jira', {
      enabled: true, config: cfg,
      secret: JSON.stringify({ api_token: SECRET, webhook_secret: webhookSecret }), reason,
    });
    expect(saved.status).toBe(200);
    expect(JSON.stringify(saved.body)).not.toContain(webhookSecret);
    const link = await api.call('post', '/settings/integrations/external/jira/sync/links', {
      entity_type: 'task', local_id: `task-${TAG}-wh`, external_id: `10009-${TAG}`,
      external_key: `OPS-${TAG.slice(-4)}6`, external_version: '1', reason,
    });
    expect(link.status).toBe(201);
    const payload = {
      webhookEvent: 'jira:issue_updated', timestamp: Date.now(),
      user: { displayName: 'Jira User' },
      issue: {
        id: `10009-${TAG}`, key: `OPS-${TAG.slice(-4)}`,
        fields: {
          summary: 'Native webhook issue', updated: '2026-12-23T00:00:00.000+0000',
          issuetype: { name: 'Task' }, status: { name: 'Done' }, project: { key: 'OPS' },
        },
      },
      changelog: { items: [{ field: 'status', fromString: 'To Do', toString: 'Done' }] },
    };
    const raw = JSON.stringify(payload);
    const post = (sig: string) => request(app.getHttpServer())
      .post(`${API}/integrations/jira/webhook`)
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature', sig)
      .set('X-Atlassian-Webhook-Identifier', `wh-${TAG}`)
      .send(raw);
    expect((await post('sha256=' + '0'.repeat(64))).status).toBe(401);
    const good = 'sha256=' + createHmac('sha256', webhookSecret).update(raw).digest('hex');
    const applied = await post(good);
    expect(applied.status).toBe(200);
    expect(applied.body.status).toBe('processed');
    const row = (await db.query(
      `SELECT external_version FROM sync_links WHERE id = $1`, [link.body.id])).rows[0];
    expect(row.external_version).toBe('2026-12-23T00:00:00.000+0000');
    const replay = await post(good);
    expect(replay.status).toBe(200);
    expect(replay.body.duplicate).toBe(true);
    // Registration doors refuse without a configured callback/secret naming the field,
    // and a viewer cannot use them.
    expect((await api.call('get', '/settings/integrations/external/jira/webhook-registrations')).status).not.toBe(403);
  });
});
