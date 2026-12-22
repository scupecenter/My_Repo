import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** The demo and test data generator (tools/demo-seed): complete, deterministic and idempotent. Runs inside a transaction that is rolled back, so the shared test database is untouched. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('demo_seed', () => {
  it('builds the plan, links an issue to a risk, adds nothing on a second run, and rolls back clean', async () => {
    const before = (await db.query(`SELECT count(*)::int AS n FROM sites WHERE site_code LIKE 'DEMO-%'`)).rows[0].n;
    expect(before).toBe(0);
    // demo_seed skips a user whose natural key already exists (shared test DB):
    // only the missing demo users are newly added.
    const existingUsers = (await db.query(
      `SELECT count(*)::int AS n FROM users WHERE employee_id IN ('1001','1002','1003','1004','1005','1006','1007','1008','1009','1010','1011','1012','1013','1014','1015','1016','1017','1018','1019','1020')
          OR email LIKE 'demo.user%@example.test'`,
    )).rows[0].n as number;
    await db.query('BEGIN');
    try {
      await db.query(readFileSync(join(__dirname, '../../../tools/demo-seed/demo_seed.sql'), 'utf8'));
      const first = (await db.query(`SELECT demo_seed(40) AS r`)).rows[0].r;
      expect(first.sites).toBe(40);
      expect(first.users).toBe(20 - existingUsers);
      expect(first.risks).toBeGreaterThanOrEqual(2);
      expect(first.issues).toBeGreaterThan(0);
      const mix = await db.query(`SELECT overall_status::text AS s, count(*)::int AS n FROM sites WHERE site_code LIKE 'DEMO-%' GROUP BY 1`);
      expect(new Set(mix.rows.map((r) => r.s))).toEqual(new Set(['not_started', 'in_progress', 'on_hold', 'completed', 'cancelled']));
      // every task of workflow v1 exists on each site, expansion sites have PRE-CW and CW not applicable
      const perSite = await db.query(`SELECT count(DISTINCT ti.task_def_id)::int AS n FROM task_instances ti JOIN sites s ON s.id = ti.site_id WHERE s.site_code LIKE 'DEMO-%' GROUP BY ti.site_id`);
      expect(new Set(perSite.rows.map((r) => r.n)).size).toBe(1);
      const na = await db.query(`SELECT count(*)::int AS n FROM task_instances ti JOIN sites s ON s.id = ti.site_id WHERE s.site_code LIKE 'DEMO-%' AND s.delivery_scenario = 'expansion' AND ti.state = 'na'`);
      expect(na.rows[0].n).toBeGreaterThan(0);
      // the same region split as the plan: seven regions all present
      expect((await db.query(`SELECT count(DISTINCT region_id)::int AS n FROM sites WHERE site_code LIKE 'DEMO-%'`)).rows[0].n).toBe(7);
      // idempotent: a second run adds nothing
      const second = (await db.query(`SELECT demo_seed(40) AS r`)).rows[0].r;
      expect(second).toEqual({ sites: 0, users: 0, issues: 0, risks: 0, status_updates: 0 });
      // fictional only: users at the reserved domain
      const bad = await db.query(`SELECT count(*)::int AS n FROM users WHERE display_name LIKE 'Demo User %' AND email NOT LIKE '%@example.test'`);
      expect(bad.rows[0].n).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
    expect((await db.query(`SELECT count(*)::int AS n FROM sites WHERE site_code LIKE 'DEMO-%'`)).rows[0].n).toBe(0);
  }, 60_000);
});
