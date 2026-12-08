import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 9431 (BR3, P-L20): tech_query_task_blocked answers only for a site inside the caller's region scope;
 * a caller with no region for the site gets false (same as "not blocked"). Rolled-back transaction.
 */
let db: PgClient;
let adminId: string;
let outsiderId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  outsiderId = (await makeUser(db, { assigned: false })).id;
});
afterAll(async () => { await db.end(); });

describe('tech_query_task_blocked 9173', () => {
  it('true in scope, false out of scope', async () => {
    await db.query('BEGIN');
    try {
      const site = (await db.query(
        `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
         SELECT 'ZZ-TQ-9173', 'tq region test', 1, id, now() FROM workflow_definitions ORDER BY version LIMIT 1 RETURNING id`)).rows[0].id;
      await db.query(
        `INSERT INTO settings (key, value) VALUES ('tech_queries.policy', '{"enabled": true, "block_linked_task": true}'::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
      await db.query(
        `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state, current_level,
           levels_required, level_round, created_by, site_id, region_id, data)
         VALUES (gen_random_uuid(), 'tech_queries', false, true, 'entry', 1, 3, 0, $1, $2, 1,
                 '{"task_code":"T-9173","status":"Open"}'::jsonb)`, [adminId, site]);
      await beginAs(db, adminId);
      const inScope = await db.query('SELECT tech_query_task_blocked($1::uuid, $2) AS b', [site, 'T-9173']);
      expect(inScope.rows[0].b).toBe(true);
      await beginAs(db, outsiderId);
      const out = await db.query('SELECT tech_query_task_blocked($1::uuid, $2) AS b', [site, 'T-9173']);
      expect(out.rows[0].b).toBe(false);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
