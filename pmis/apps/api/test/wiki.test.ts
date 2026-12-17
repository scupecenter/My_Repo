import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { type Actor, actor } from './wf-helpers';

// 9518: the scheduled-producer doors refuse a session without their signed job context; run the call as that job, then clear it.
const jobQuery = async (job: string, sql: string, params?: unknown[]) => {
  await db.query(`SELECT set_config('app.job_name', $1, false)`, [job]);
  try {
    return await db.query(sql, params);
  } finally {
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  }
};


/**
 * Migration 4250 (FT-08): the wiki. Pages are created under the Library view, saved only by the owner or a System Admin
 * (a stale If-Match is 412, a missing one 428), verified by the owner, and listed as stale once the re-verification falls
 * due. The wiki_verification_due alert kind fires once per page and due date through the daily alert-rules run.
 */
let app: NestExpressApplication;
let db: PgClient;
let adminId: string;
let owner: Actor;
let stranger: Actor;
let nobody: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  owner = await actor(app, db, { level: 'entry', grants: [...G('library', 'view'), ...G('documents', 'edit')], regions: null, modules: null });
  stranger = await actor(app, db, { level: 'entry', grants: [...G('library', 'view'), ...G('documents', 'edit')], regions: null, modules: null });
  nobody = await actor(app, db, { level: 'view', grants: G('approvals', 'view'), regions: [5], modules: null });
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770202)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770202)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/wiki';
const PAGE = (over: Record<string, unknown> = {}) => ({
  team: `HSE-${randomUUID().slice(0, 8)}`,
  title: 'Lifting plan',
  // The slug is globally unique (4250): a fresh one per page, as the title-derived one would repeat.
  slug: `lifting-plan-${randomUUID().slice(0, 8)}`,
  body: [{ type: 'h1', text: 'Lifting plan' }, { type: 'p', text: 'Check the slings before every lift.' }],
  ...over,
});

const create = async () => {
  const res = await owner.api.call('post', PATH, PAGE());
  expect(res.status).toBe(201);
  return res.body as { id: string; version: number; verification_state: string; due_at: string; owner: { id: string } };
};

describe('wiki pages (4250)', () => {
  it('creates a page as unverified, then reads it back in the list', async () => {
    const p = await create();
    expect(p.verification_state).toBe('unverified');
    expect(p.owner.id).toBe(owner.user.id);
    const got = await owner.api.call('get', `${PATH}/${p.id}`);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ id: p.id, title: 'Lifting plan' });
    const list = await owner.api.call('get', PATH);
    expect(list.status).toBe(200);
    expect(list.body.items.some((x: { id: string }) => x.id === p.id)).toBe(true);
  });

  it('refuses the wiki without the Library view', async () => {
    expect((await nobody.api.call('get', PATH)).status).toBe(403);
    expect((await nobody.api.call('post', PATH, PAGE())).status).toBe(403);
  });

  it('saves only for the owner or an admin, with If-Match (428 without it, 412 on a stale version)', async () => {
    const p = await create();
    expect((await owner.api.call('put', `${PATH}/${p.id}`, PAGE({ title: 'Changed' }))).status).toBe(428);
    expect((await stranger.api.call('put', `${PATH}/${p.id}`, PAGE({ title: 'Changed' }), { 'If-Match': `"${p.version}"` })).status).toBe(403);
    expect((await owner.api.call('put', `${PATH}/${p.id}`, PAGE({ title: 'Changed' }), { 'If-Match': '"99"' })).status).toBe(412);
    const ok = await owner.api.call('put', `${PATH}/${p.id}`, PAGE({ title: 'Changed' }), { 'If-Match': `"${p.version}"` });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ id: p.id, title: 'Changed', version: p.version + 1 });
  });

  it('verifies a page (owner only) and keeps it out of the stale list', async () => {
    const p = await create();
    expect((await stranger.api.call('post', `${PATH}/${p.id}/verify`, {})).status).toBe(403);
    const v = await owner.api.call('post', `${PATH}/${p.id}/verify`, { reverify_days: 90 });
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ id: p.id, verification_state: 'verified', reverify_days: 90 });
    expect(v.body.last_verified_at).toBeTruthy();
    const stale = await owner.api.call('get', `${PATH}/stale`);
    expect(stale.status).toBe(200);
    expect(stale.body.items.some((x: { id: string }) => x.id === p.id)).toBe(false);
  });

  it('rejects a child under itself and a bad owner', async () => {
    const p = await create();
    const self = await owner.api.call('put', `${PATH}/${p.id}`, PAGE({ parent_id: p.id }), { 'If-Match': `"${p.version}"` });
    expect(self.status).toBe(422);
    const badOwner = await owner.api.call('post', PATH, PAGE({ owner_id: randomUUID() }));
    expect(badOwner.status).toBe(422);
  });
});

describe('wiki_verification_due alert kind (4250)', () => {
  it('accepts the params and fires once per page and due date', async () => {
    const errs = (await db.query(`SELECT alert_rule_params_errs('wiki_verification_due', '{"days_before": 14}'::jsonb) AS e`)).rows[0].e as unknown[];
    expect(errs).toHaveLength(0);
    const bad = (await db.query(`SELECT alert_rule_params_errs('wiki_verification_due', '{"days_before": 400}'::jsonb) AS e`)).rows[0].e as unknown[];
    expect(bad.length).toBeGreaterThan(0);

    const p = await create();
    const code = `wiki-due-${randomUUID().slice(0, 8)}`;
    const rule = {
      code, kind: 'wiki_verification_due', params: { days_before: 14 }, audience: { type: 'system_admin' },
      title_en: 'Wiki page due: {{page}}', title_ar: 'صفحة ويكي مستحقة: {{page}}',
      body_en: '{{page}} is due {{due}} ({{days}} days).', body_ar: '{{page}} مستحقة {{due}} ({{days}} يوم).',
      link: '/wiki', enabled: true,
    };
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const saved = await db.query('SELECT admin_alert_rule_save($1::jsonb, $2, $3::uuid, $4::int) AS j', [JSON.stringify(rule), 'Wiki due test', null, null]);
    const ruleId = (saved.rows[0].j as { id: string }).id;
    // The page is due 90 days after creation: run the daily evaluation on that day.
    const dueDay = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
    const due = new Date(p.due_at).toISOString().slice(0, 10);
    await jobQuery('alert_rules', `SELECT alert_rules_run($1::date) AS n`, [dueDay]);
    const fires = Number((await db.query('SELECT count(*)::int AS n FROM alert_rule_fires WHERE rule_id = $1 AND target = $2', [ruleId, p.id])).rows[0].n);
    expect(fires).toBe(1);
    const period = `due:${due}`;
    const notes = Number((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'alert_rule' AND link = '/wiki' AND title LIKE $1`, [`%${'Lifting plan'}%`])).rows[0].n);
    expect(notes).toBeGreaterThanOrEqual(1);
    await jobQuery('alert_rules', `SELECT alert_rules_run($1::date) AS n`, [dueDay]);
    const again = Number((await db.query('SELECT count(*)::int AS n FROM alert_rule_fires WHERE rule_id = $1 AND period_key = $2 AND target = $3', [ruleId, period, p.id])).rows[0].n);
    expect(again).toBe(1);
    await db.query('SELECT admin_alert_rule_save($1::jsonb, $2, $3::uuid, $4::int) AS j',
      [JSON.stringify({ ...rule, enabled: false }), 'Wiki due test off', ruleId, 1]);
    await db.query('ROLLBACK');
  });
});
