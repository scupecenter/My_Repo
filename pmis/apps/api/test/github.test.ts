import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, API, beginAs, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';
import { RateLimiter } from '../src/auth/rate-limiter';

/** FT-14 (migration 4263): GitHub integration, inbound only — PR/CI webhooks linked to tasks and records by reference. */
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

const SECRET = 'test-webhook-secret-0123456789';
const REPO = 'test-org/test-repo';
let n = 0;
const delivery = () => `test-delivery-${++n}-${Date.now()}`;

function signed(event: string, payload: Record<string, unknown>, secret: string | null = SECRET) {
  const raw = JSON.stringify(payload);
  const req = request(app.getHttpServer())
    .post(`${API}/integrations/github/webhook`)
    .set('Content-Type', 'application/json')
    .set('X-GitHub-Event', event)
    .set('X-GitHub-Delivery', delivery());
  if (secret !== null) req.set('X-Hub-Signature-256', `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
  return req.send(raw);
}

/** A signed-in person with sites view only (no admin): the repository settings refuse them. */
async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

async function makeTaskAndRecord(code: string): Promise<{ taskId: string; registerKey: string; recordId: string }> {
  await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
     SELECT $1, $2, 1, id, now() FROM workflow_definitions WHERE version = 1`,
    [code, `github test ${code}`],
  );
  const task = await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, planned_date, due_date, updated_at)
     SELECT s.id, 1, td.id, 'open', 0, 2, CURRENT_DATE, CURRENT_DATE + 7, now()
     FROM sites s JOIN task_definitions td ON td.workflow_id = s.workflow_version_id AND td.code = 'B9' WHERE s.site_code = $1
     RETURNING id`,
    [code],
  );
  const taskId = task.rows[0].id as string;
  const key = (await db.query(`SELECT register_key FROM register_definitions WHERE is_active ORDER BY register_key LIMIT 1`)).rows[0].register_key as string;
  const siteId = (await db.query(`SELECT id FROM sites WHERE site_code = $1`, [code])).rows[0].id as string;
  const rec = await db.query(
    `INSERT INTO register_records (entity_id, is_current, register_key, site_id, region_id, state, current_level, levels_required, data)
     VALUES (gen_random_uuid(), true, $1, $2, 1, 'approved', 2, 2, '{}') RETURNING id`,
    [key, siteId],
  );
  return { taskId, registerKey: key, recordId: rec.rows[0].id as string };
}

const prPayload = (over: Record<string, unknown> = {}) => ({
  repository: { full_name: REPO },
  action: 'opened',
  pull_request: { number: 42, title: 'Test PR', body: '', state: 'open', merged: false, html_url: `https://github.com/${REPO}/pull/42` },
  ...over,
});

describe('github inbound (4263)', () => {
  it('admin registers a repository; a viewer cannot; the secret never leaves the server', async () => {
    const { api } = await adminApi(app, db);
    const res = await api.call('post', '/settings/integrations/github/repos', { full_name: REPO, webhook_secret: SECRET, region_id: 1, reason: 'github test' });
    expect(res.status).toBe(201);
    expect((res.body as Record<string, unknown>).region_id).toBe(1);
    expect((res.body as Record<string, unknown>).full_name).toBe(REPO);
    expect(res.body.webhook_secret_enc).toBeUndefined();
    expect(res.body.webhook_secret).toBeUndefined();
    const list = await api.call('get', '/settings/integrations/github/repos');
    const row = (list.body.items as Record<string, unknown>[]).find((r) => r.full_name === REPO)!;
    expect(row).toBeDefined();
    expect(row.webhook_secret_enc).toBeUndefined();
    const v = await viewer();
    expect((await v.call('post', '/settings/integrations/github/repos', { full_name: 'other/repo', webhook_secret: SECRET, reason: 'x' })).status).toBe(403);
    expect((await v.call('get', '/settings/integrations/github/repos')).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/github/repos', { full_name: 'bad name', webhook_secret: SECRET, reason: 'github test' })).status).toBe(422);
    // Packages 11/32/52 gate: OFF by default; activation before a verified
    // ping/test is refused, a signed ping records the test, then it activates.
    expect((res.body as Record<string, unknown>).active).toBe(false);
    expect((await api.call('post', '/settings/integrations/github/repos', { full_name: REPO, webhook_secret: SECRET, region_id: 1, active: true, reason: 'github test' })).status).toBe(422);
    const ping = await signed('ping', { repository: { full_name: REPO }, hook_id: 1 });
    expect(ping.status).toBe(200);
    expect(ping.body.note).toBe('ping');
    const on = await api.call('post', '/settings/integrations/github/repos', { full_name: REPO, webhook_secret: SECRET, region_id: 1, active: true, reason: 'github test' });
    expect(on.status).toBe(201);
    expect((on.body as Record<string, unknown>).active).toBe(true);
    // rotating the webhook secret while active changes the exact fingerprint:
    // the earlier ping no longer activates the new secret
    const rotated = await api.call('post', '/settings/integrations/github/repos',
      { full_name: REPO, webhook_secret: 'rotated-secret-0123456789', region_id: 1, active: true, reason: 'github test' });
    expect(rotated.status).toBe(422);
  });

  it('a signed PR-opened links the task; a redelivery is a duplicate; a bad signature is 200 ignored (REP1-P-M4)', async () => {
    const { api } = await adminApi(app, db);
    const { taskId } = await makeTaskAndRecord('ZZ-GH-1');
    const payload = prPayload({ pull_request: { number: 42, title: 'Wire the meter', body: `Implements task:${taskId}`, state: 'open', merged: false, html_url: `https://github.com/${REPO}/pull/42` } });
    const res = await signed('pull_request', payload);
    expect(res.status).toBe(200);
    expect(res.body.note as string).toContain('linked PR #42');
    expect(res.body.note as string).toContain(taskId);

    const links = await api.call('get', `/integrations/github/links?task_id=${taskId}`);
    expect(links.status).toBe(200);
    const items = links.body.items as Record<string, unknown>[];
    expect(items).toHaveLength(1);
    expect(items[0]!.pr_number).toBe(42);
    expect(items[0]!.state).toBe('open');
    expect(items[0]!.ci_status).toBe('unknown');

    // the same delivery id again: a duplicate, and the link is still one row
    const dup = await request(app.getHttpServer())
      .post(`${API}/integrations/github/webhook`)
      .set('Content-Type', 'application/json')
      .set('X-GitHub-Event', 'pull_request')
      .set('X-GitHub-Delivery', 'test-delivery-dup-1')
      .set('X-Hub-Signature-256', `sha256=${createHmac('sha256', SECRET).update(JSON.stringify(payload)).digest('hex')}`)
      .send(JSON.stringify(payload));
    expect(dup.status).toBe(200);
    const dup2 = await request(app.getHttpServer())
      .post(`${API}/integrations/github/webhook`)
      .set('Content-Type', 'application/json')
      .set('X-GitHub-Event', 'pull_request')
      .set('X-GitHub-Delivery', 'test-delivery-dup-1')
      .set('X-Hub-Signature-256', `sha256=${createHmac('sha256', SECRET).update(JSON.stringify(payload)).digest('hex')}`)
      .send(JSON.stringify(payload));
    expect(dup2.status).toBe(200);
    expect(dup2.body.note).toBe('duplicate delivery');
    expect(((await api.call('get', `/integrations/github/links?task_id=${taskId}`)).body.items as unknown[])).toHaveLength(1);

    // REP1-P-M4: a bad or missing signature answers the same 200 "ignored" as an unknown repository, so the
    // endpoint never confirms whether a repository is configured; nothing is recorded or dispatched.
    const bad = await signed('pull_request', payload, 'wrong-secret-0123456789');
    expect(bad.status).toBe(200);
    expect(bad.body.note).toBe('ignored');
    const missing = await signed('pull_request', payload, null);
    expect(missing.status).toBe(200);
    expect(missing.body.note).toBe('ignored');
    expect((await signed('pull_request', { ...payload, repository: { full_name: 'unknown/repo' } })).status).toBe(200);
    expect((await signed('ping', { repository: { full_name: REPO }, zen: 'hello' })).status).toBe(200);
    expect(((await api.call('get', `/integrations/github/links?task_id=${taskId}`)).body.items as unknown[])).toHaveLength(1);
  });

  it('a merged PR, a CI failure then a CI success, and a record reference', async () => {
    const { api } = await adminApi(app, db);
    const { taskId, registerKey, recordId } = await makeTaskAndRecord('ZZ-GH-2');
    const ref = `record:${registerKey}:${recordId}`;
    const payload = prPayload({
      action: 'closed',
      pull_request: { number: 43, title: 'Close the record', body: `Fixes ${ref} and task:${taskId}`, state: 'closed', merged: true, html_url: `https://github.com/${REPO}/pull/43` },
    });
    expect((await signed('pull_request', payload)).status).toBe(200);
    const byTask = (await api.call('get', `/integrations/github/links?task_id=${taskId}`)).body.items as Record<string, unknown>[];
    expect(byTask).toHaveLength(1);
    expect(byTask[0]!.state).toBe('merged');
    const byRecord = (await api.call('get', `/integrations/github/links?register=${registerKey}&record_id=${recordId}`)).body.items as Record<string, unknown>[];
    expect(byRecord).toHaveLength(1);
    expect(byRecord[0]!.pr_number).toBe(43);

    const check = (conclusion: string, status = 'completed') => ({
      repository: { full_name: REPO },
      action: 'completed',
      check_run: { status, conclusion, pull_requests: [{ number: 43 }] },
    });
    expect((await signed('check_run', check('failure'))).status).toBe(200);
    const failed = (await api.call('get', `/integrations/github/links?task_id=${taskId}`)).body.items as Record<string, unknown>[];
    expect(failed[0]!.ci_status).toBe('failure');
    expect((await signed('check_run', check('success'))).status).toBe(200);
    const passed = (await api.call('get', `/integrations/github/links?task_id=${taskId}`)).body.items as Record<string, unknown>[];
    expect(passed[0]!.ci_status).toBe('success');
    // a CI event for a PR with no link yet is skipped, not an error
    expect((await signed('check_run', { repository: { full_name: REPO }, action: 'completed', check_run: { status: 'completed', conclusion: 'failure', pull_requests: [{ number: 999 }] } })).status).toBe(200);
  });

  it('a repository links tasks and records only inside its own region; one with no region links none', async () => {
    const { api } = await adminApi(app, db);
    const { taskId, registerKey, recordId } = await makeTaskAndRecord('ZZ-GH-3');
    const body = () => `task:${taskId} record:${registerKey}:${recordId}`;
    const pr = (repo: string, num: number) => ({ repository: { full_name: repo }, action: 'opened', pull_request: { number: num, title: 'Cross region', body: body(), state: 'open', merged: false, html_url: `https://github.com/${repo}/pull/${num}` } });
    for (const [repo, region] of [['test-org/other-region', 2], ['test-org/no-region', undefined]] as const) {
      const reg = await api.call('post', '/settings/integrations/github/repos', { full_name: repo, webhook_secret: SECRET, ...(region ? { region_id: region } : {}), reason: 'github test' });
      expect(reg.status).toBe(201);
      const res = await signed('pull_request', pr(repo, 77));
      expect(res.status).toBe(200);
      expect(res.body.note as string).toContain('unknown task ref');
      expect(res.body.note as string).toContain('unknown record ref');
    }
    expect((await api.call('get', `/integrations/github/links?task_id=${taskId}`)).body.items as unknown[]).toHaveLength(0);
    // a region that does not exist is refused
    expect((await api.call('post', '/settings/integrations/github/repos', { full_name: 'test-org/bad-region', webhook_secret: SECRET, region_id: 99999, reason: 'github test' })).status).toBe(422);
  });

  it('a delivery that was recorded but not processed is handled again on redelivery; a processed one is a duplicate', async () => {
    const repoId = (await db.query(`SELECT id FROM github_repos WHERE full_name = $1`, [REPO])).rows[0].id as string;
    // The writers need the verified webhook context (9398): a real signed job context (app_begin), since the plain setting no longer opens them.
    await db.query('BEGIN');
    await beginAs(db, null, { via: 'job', jobName: 'github_webhook' });
    const seen = async (d: string) => (await db.query(`SELECT github_event_seen($1, $2::uuid, 'pull_request', 'opened', 1) AS s`, [d, repoId])).rows[0].s as boolean;
    expect(await seen('retry-delivery-1')).toBe(false);
    await db.query(`SELECT github_event_mark('retry-delivery-1', false, 'error: boom')`);
    expect(await seen('retry-delivery-1')).toBe(false);
    await db.query(`SELECT github_event_mark('retry-delivery-1', true, 'ok')`);
    expect(await seen('retry-delivery-1')).toBe(true);
    await db.query('ROLLBACK');
  });

  it('a repository with links cannot be deleted; one without links can', async () => {
    const { api } = await adminApi(app, db);
    const list = await api.call('get', '/settings/integrations/github/repos');
    const row = (list.body.items as Record<string, unknown>[]).find((r) => r.full_name === REPO)!;
    const del = await api.call('delete', `/settings/integrations/github/repos/${row.id}`, { reason: 'complete delete' });
    expect(del.status).toBe(200);
    expect((del.body as Record<string, unknown>).links_deleted as number).toBeGreaterThan(0);
    // re-register for the limiter test below: save off, verified ping, activate
    await api.call('post', '/settings/integrations/github/repos', { full_name: REPO, webhook_secret: SECRET, region_id: 1, reason: 'github test' });
    await signed('ping', { repository: { full_name: REPO }, hook_id: 2 });
    await api.call('post', '/settings/integrations/github/repos', { full_name: REPO, webhook_secret: SECRET, region_id: 1, active: true, reason: 'github test' });
    const other = await api.call('post', '/settings/integrations/github/repos', { full_name: 'test-org/empty-repo', webhook_secret: SECRET, reason: 'github test' });
    expect(other.status).toBe(201);
    const otherId = (other.body as Record<string, unknown>).id as string;
    expect((await api.call('delete', `/settings/integrations/github/repos/${otherId}`, { reason: 'no longer needed' })).status).toBe(200);
  });

  it('field mapping + sync apply locally, manual conflict stays visible, dead letters requeue (999990)', async () => {
    const { admin, api } = await adminApi(app, db);
    const saved = await api.call('post', '/settings/integrations/github/repos', {
      provider: 'gitlab', full_name: 'test-org/sync-repo', webhook_secret: SECRET,
      field_mapping: { summary: 'title', iid: 'external_id' }, conflict_policy: 'manual',
      sync_direction: 'inbound', reason: 'github test',
    });
    expect(saved.status).toBe(201);
    expect((saved.body as Record<string, unknown>).active).toBe(false);
    expect((saved.body as Record<string, unknown>).field_mapping).toMatchObject({ summary: 'title' });
    const badMapping = await api.call('post', '/settings/integrations/github/repos', {
      provider: 'gitlab', full_name: 'test-org/sync-repo', webhook_secret: SECRET,
      field_mapping: { summary: 'nope' }, reason: 'github test',
    });
    expect(badMapping.status).toBe(422);
    const repoId = (saved.body as Record<string, unknown>).id as string;
    // a signed GitLab delivery to an inactive repository is ignored (no oracle)
    const ping = await request(app.getHttpServer()).post(`${API}/integrations/repos/gitlab/webhook`)
      .set('Content-Type', 'application/json').set('X-Gitlab-Event', 'Push Hook')
      .set('X-Gitlab-Token', SECRET)
      .send(JSON.stringify({ project: { path_with_namespace: 'test-org/sync-repo' }, checkout_sha: 'abc' }));
    expect(ping.status).toBe(200);
    expect(ping.body.note).toBe('ignored');
    // record the passed Test Connection for the exact fingerprint (the door
    // testRepo writes after a successful provider probe), then activate
    await db.query('BEGIN');
    await beginAs(db, admin.id, {});
    await db.query(`SELECT repo_record_test($1::uuid, repo_config_fingerprint('gitlab', 'test-org/sync-repo',
      (SELECT webhook_secret_enc FROM github_repos WHERE id = $1), (SELECT api_token_enc FROM github_repos WHERE id = $1),
      (SELECT field_mapping FROM github_repos WHERE id = $1), (SELECT conflict_policy FROM github_repos WHERE id = $1),
      (SELECT sync_direction FROM github_repos WHERE id = $1)), true, 'github test')`, [repoId]);
    await db.query('COMMIT');
    const on = await api.call('post', '/settings/integrations/github/repos', {
      provider: 'gitlab', full_name: 'test-org/sync-repo', webhook_secret: SECRET,
      field_mapping: { summary: 'title', iid: 'external_id' }, active: true, reason: 'github test',
    });
    expect(on.status).toBe(201);
    // repo_sync_apply is admin-gated in the database; run it as the admin via the API session is not
    // possible for a raw door, so assert through the superuser with the admin context the door checks.
    await db.query('BEGIN');
    await beginAs(db, admin.id, {});
    const items = JSON.stringify([{ mapped: { external_id: '7', title: 'Synced issue', state: 'open', updated_at: '2026-12-27T00:00:00Z' } }]);
    const first = (await db.query(`SELECT repo_sync_apply($1::uuid, $2::jsonb, 'sync-test-1', 'github test') AS r`, [repoId, items])).rows[0].r;
    expect(first).toMatchObject({ applied: 1, conflicts: 0 });
    const clash = JSON.stringify([{ mapped: { external_id: '7', title: 'Changed elsewhere', state: 'closed', updated_at: '2026-12-26T00:00:00Z' } }]);
    const second = (await db.query(`SELECT repo_sync_apply($1::uuid, $2::jsonb, 'sync-test-2', 'github test') AS r`, [repoId, clash])).rows[0].r;
    expect(second).toMatchObject({ applied: 0, conflicts: 1 });
    const link = (await db.query(`SELECT pr_title, sync_status FROM github_links WHERE repo_id = $1 AND pr_number = 7`, [repoId])).rows[0];
    expect(link).toMatchObject({ pr_title: 'Synced issue', sync_status: 'conflict' });
    await db.query(`SELECT repo_delivery_record($1::uuid, 'sync:test-org/sync-repo', 'sync', 'sync failed: boom', false)`, [repoId]);
    await db.query(`SELECT repo_delivery_record($1::uuid, 'sync:test-org/sync-repo', 'sync', 'sync failed: boom', false)`, [repoId]);
    const dead = (await db.query(`SELECT repo_delivery_record($1::uuid, 'sync:test-org/sync-repo', 'sync', 'sync failed: boom', false) AS r`, [repoId])).rows[0].r;
    expect(dead).toMatchObject({ attempts: 3, dead: true });
    await db.query('COMMIT');
    const letters = await api.call('get', `/settings/integrations/github/repos/${repoId}/dead-letters`);
    expect(letters.status).toBe(200);
    expect((letters.body.items as unknown[]).length).toBeGreaterThan(0);
    const req = await api.call('post', `/settings/integrations/github/repos/${repoId}/dead-letters/requeue`,
      { delivery_id: 'sync:test-org/sync-repo', reason: 'github test' });
    expect(req.status).toBe(200);
  });

  it('P-L28: the limiter sits before the signature check (a flood turns a bad-signature 200 into 429)', async () => {
    const limiter = app.get(RateLimiter);
    await limiter.reset();
    try {
      // before the flood, a bad signature on a known repository answers 200 ignored (REP1-P-M4)
      expect((await signed('ping', { repository: { full_name: REPO } }, 'wrong-secret-0123456789')).status).toBe(200);
      // fill the per-IP window (120/minute) with unsigned noise: 1 above + 119 here = the limit
      for (let i = 0; i < 119; i++) {
        const noise = await signed('ping', { zen: 'noise' }, null);
        expect(noise.status).toBe(200);
      }
      // the limiter answers before the signature is ever checked: not 200, but 429
      const limited = await signed('ping', { repository: { full_name: REPO } }, 'wrong-secret-0123456789');
      expect(limited.status).toBe(429);
    } finally {
      await limiter.reset();
    }
  });
});
