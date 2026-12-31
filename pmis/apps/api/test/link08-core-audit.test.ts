import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

/** LINK-08: one automation_action audit row per executed core action. */
let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

describe('LINK-08 core audit', () => {
  it('a successful create writes one automation_action row for the rule', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      const rule = (await db.query(
        `INSERT INTO automation_flows (code, name_en, name_ar, trigger, actions, enabled, created_by, updated_by)
         VALUES ('link08-create', 'link08', 'link08', '{"kind":"record_event","event":"created"}'::jsonb,
           '[{"type":"create","register_key":"risks","fields":{}}]'::jsonb, true, $1, $1) RETURNING id`,
        [admin.user.id])).rows[0].id;
      const src = (await db.query(
        `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state,
           levels_required, data, created_by)
         VALUES (gen_random_uuid(), 'issues', true, true, 'entry', 1, '{}'::jsonb, $1) RETURNING id`,
        [admin.user.id])).rows[0].id;
      await db.query('SET LOCAL ROLE sham_app');
      await db.query(
        `SELECT automation_flow_fire($1::uuid, 'event:link08', $2::text, '{}'::jsonb)`, [rule, src]);
      await db.query('RESET ROLE');
      const rows = (await db.query(
        `SELECT after FROM audit_log
          WHERE action = 'automation_action' AND entity_id = $1`, [rule])).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0].after.type).toBe('create');
      expect(rows[0].after.created_record_id).toBeTruthy();
    } finally { await db.query('ROLLBACK'); }
  });
});
