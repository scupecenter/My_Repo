import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JobsService } from '../src/jobs/jobs.service';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor } from './wf-helpers';

/** Migration 0838 (contract 0.15.838): personal alert rules. Own rules only, validated, switched off and never deleted, the daily run, the personal switch. */
let app: NestExpressApplication;
let db: PgClient;
let a: Actor;
let b: Actor;
let saved: { had: boolean; value: unknown };
/** The daily run goes through the job path (signed job context); a bare session is refused by the door of my_alert_rules_run. */
const runMine = async (): Promise<number> => (app.get(JobsService) as unknown as { myAlertRules(): Promise<number> }).myAlertRules();

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  b = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  const r = await db.query(`SELECT value FROM settings WHERE key = 'notifications.personal'`);
  saved = { had: r.rowCount === 1, value: r.rows[0]?.value };
});
afterAll(async () => {
  if (saved.had) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'notifications.personal'`, [JSON.stringify(saved.value)]);
  else await db.query(`DELETE FROM settings WHERE key = 'notifications.personal'`);
  await db.end();
  await app.close();
});

describe('personal alert rules', () => {
  it('creates, lists only the own rules, switches one off with If-Match and rejects bad input', async () => {
    const c = await a.api.call('post', '/me/alert-rules', { label: 'Stale', states: ['entry', 'in_review'], days: 7 });
    expect(c.status).toBe(201);
    const id = c.body.id as string;
    const mine = await a.api.call('get', '/me/alert-rules');
    expect(mine.body.items.map((x: { id: string }) => x.id)).toContain(id);
    const other = await b.api.call('get', '/me/alert-rules');
    expect(other.body.items.map((x: { id: string }) => x.id)).not.toContain(id);
    expect((await b.api.call('put', `/me/alert-rules/${id}`, { states: ['entry'], days: 3 }, { 'If-Match': '"1"' })).status).toBe(404);
    const off = await a.api.call('put', `/me/alert-rules/${id}`, { label: 'Stale', states: ['entry', 'in_review'], days: 7, enabled: false }, { 'If-Match': '"1"' });
    expect(off.status).toBe(200);
    expect((await a.api.call('put', `/me/alert-rules/${id}`, { states: ['entry'], days: 3 }, { 'If-Match': '"1"' })).status).toBe(412);
    expect((await a.api.call('post', '/me/alert-rules', { states: ['entry'], days: 0 })).status).toBe(422);
    expect((await a.api.call('post', '/me/alert-rules', { states: ['entry'], days: 3, register_key: 'no_such_register' })).status).toBe(422);
  });

  it('writes one notice per record and day for an own idle record, and nothing for a switched-off rule or a record of someone else', async () => {
    const def = (await db.query(`SELECT register_key FROM register_definitions ORDER BY register_key LIMIT 1`)).rows[0].register_key as string;
    const c = await a.api.call('post', '/me/alert-rules', { states: ['entry'], days: 1, register_key: def });
    expect(c.status).toBe(201);
    const mk = async (by: string) => (await db.query(
      `INSERT INTO register_records (entity_id, register_key, is_global, state, data, created_by, created_at, updated_at) VALUES (gen_random_uuid(), $1, true, 'entry', '{"code":"X"}'::jsonb, $2, now() - interval '5 days', now() - interval '5 days') RETURNING id`, [def, by])).rows[0].id as string;
    await mk(a.user.id);
    await mk(b.user.id);
    const n1 = await runMine();
    expect(n1).toBeGreaterThanOrEqual(1);
    const mine = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule' AND title = 'A record of yours has been idle'`, [a.user.id])).rows[0].n as number;
    expect(mine).toBe(1);
    const theirs = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title = 'A record of yours has been idle'`, [b.user.id])).rows[0].n as number;
    expect(theirs).toBe(0);
    await runMine();
    expect((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title = 'A record of yours has been idle'`, [a.user.id])).rows[0].n).toBe(1);
  });

  it('closes the door when the administrator switched the personal layer off', async () => {
    await db.query(`INSERT INTO settings (key, value, description, updated_at) VALUES ('notifications.personal', '{"allow_personal": false}'::jsonb, 'test', now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    expect((await a.api.call('post', '/me/alert-rules', { states: ['entry'], days: 3 })).status).toBe(403);
    expect((await a.api.call('get', '/me/alert-rules')).body.allowed).toBe(false);
  });

  it('refuses my_alert_rules_run for a bare session (door rule: a signed-in person or the signed job)', async () => {
    await expect(db.query('SELECT my_alert_rules_run()')).rejects.toThrow(/sign in or job context required/);
  });
});
