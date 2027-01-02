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
    await db.query('BEGIN');
    try {
      await db.query(readFileSync(join(__dirname, '../../../tools/demo-seed/demo_seed.sql'), 'utf8'));
      // Suites run in parallel on one shared database, and a parallel suite
      // can hold a user inside the reserved demo block (employee ids
      // 1001..1020 / demo.userNN@example.test) while this test runs:
      // demo_seed skips a slot that is already taken, by design, so the
      // number it creates is 20 minus the slots already occupied -- not a
      // flat 20 (run 51551842391: one slot was held, first.users was 19).
      // Count the occupied slots in the same transaction, immediately
      // before the call, and prove completeness below: after the run,
      // every one of the 20 slots is present.
      const occupied = (await db.query(
        `SELECT count(*)::int AS n FROM generate_series(1, 20) AS i
          WHERE EXISTS (SELECT 1 FROM users
                         WHERE employee_id = (1000 + i)::text
                            OR email = 'demo.user' || lpad(i::text, 2, '0') || '@example.test')`)).rows[0].n as number;
      const first = (await db.query(`SELECT demo_seed(40) AS r`)).rows[0].r;
      expect(first.sites).toBe(40);
      expect(first.users).toBe(20 - occupied);
      const slots = (await db.query(
        `SELECT count(*)::int AS n FROM generate_series(1, 20) AS i
          WHERE EXISTS (SELECT 1 FROM users
                         WHERE employee_id = (1000 + i)::text
                            OR email = 'demo.user' || lpad(i::text, 2, '0') || '@example.test')`)).rows[0].n as number;
      expect(slots).toBe(20);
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
