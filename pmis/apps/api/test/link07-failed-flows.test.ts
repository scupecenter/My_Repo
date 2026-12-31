import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { makeSite, plainAdmin, type Actor } from './wf-helpers';

/** LINK-07: failed core actions stay pending/dead; create + task makes both. */
let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

async function flow(code: string, actions: unknown): Promise<string> {
  return (await db.query(
    `INSERT INTO automation_flows (code, name_en, name_ar, trigger, actions, enabled, created_by, updated_by)
     VALUES ($1, $1, $1, '{"kind":"record_event","event":"created"}'::jsonb, $2::jsonb, true, $3, $3)
     RETURNING id`, [code, JSON.stringify(actions), admin.user.id])).rows[0].id;
}
async function sourceRecord(): Promise<string> {
  return (await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state,
       levels_required, data, created_by)
     VALUES (gen_random_uuid(), 'issues', true, true, 'entry', 1, '{}'::jsonb, $1) RETURNING id`,
    [admin.user.id])).rows[0].id;
}

describe('LINK-07 failed flows', () => {
  it('a failing create returns -1 to the dispatcher, fire row failed, event pending', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      const rule = await flow('link07-bad-create', [
        { type: 'create', register_key: 'no_such_register_xyz', fields: {} }]);
      const src = await sourceRecord();
      await db.query('SET LOCAL ROLE sham_app');
      const fireN = (await db.query(
        `SELECT automation_flow_fire($1::uuid, 'event:link07-bad', $2::text, '{}'::jsonb) AS n`,
        [rule, src])).rows[0].n;
      expect(fireN).toBe(-1);
      await db.query('RESET ROLE');
      const fire = (await db.query(
        `SELECT status, error FROM automation_flow_fires WHERE rule_id = $1`, [rule])).rows[0];
      expect(fire.status).toBe('failed');
      expect(fire.error).toBeTruthy();
      const outbox = (await db.query(
        `SELECT status FROM automation_event_outbox WHERE dedupe_key = 'link07-bad'`)).rows[0];
      expect(outbox.status).toBe('pending');
      const log = (await db.query(`SELECT automation_run_log_json(50) AS j`)).rows[0].j;
      expect(log.runs[0].status).toBe('failed');
    } finally { await db.query('ROLLBACK'); }
  });

  it('a create + task rule produces both the draft and the task', async () => {
    await db.query('BEGIN');
    try {
      const site = await makeSite(db, 5, { prefix: 'L07' });
      await beginAs(db, admin.user.id, {});
      await db.query(
        `UPDATE settings SET value = value || '{"create":true}'::jsonb
          WHERE key = 'automation.orchestration'`);
      const def = (await db.query(
        `SELECT code FROM task_definitions WHERE is_active ORDER BY code LIMIT 1`)).rows[0].code;
      const rule = await flow('link07-create-task', [
        { type: 'create', register_key: 'risks', fields: {} },
        { type: 'task_create', task_def_code: def, site_id: site.id, due_days: 3 }]);
      const src = await sourceRecord();
      await db.query('SET LOCAL ROLE sham_app');
      const n = (await db.query(
        `SELECT automation_flow_fire($1::uuid, 'event:link07-both', $2::text, '{}'::jsonb) AS n`,
        [rule, src])).rows[0].n;
      await db.query('RESET ROLE');
      expect(n).toBeGreaterThanOrEqual(2);
      const drafts = (await db.query(
        `SELECT count(*)::int AS n FROM register_records
          WHERE register_key = 'risks' AND origin -> 'automation' ->> 'flow_id' = $1`,
        [rule])).rows[0].n;
      expect(drafts).toBe(1);
      const tasks = (await db.query(
        `SELECT count(*)::int AS n FROM automation_flow_task_runs
          WHERE rule_id = $1 AND status = 'done' AND task_id IS NOT NULL`, [rule])).rows[0].n;
      expect(tasks).toBe(1);
    } finally { await db.query('ROLLBACK'); }
  });
});
