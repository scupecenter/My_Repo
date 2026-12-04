import { Client as AppClient, type Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { addAssignment, makeSite, makeTask, newRole } from './wf-helpers';

/** Migration 1840: the rates setting, the totals function, and the one policy on time_entries. */
let db: PgClient;
let adminId: string;
let userId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db)).id;
});
afterAll(async () => {
  await db.end();
});

describe('hourly rates and labor totals (1840)', () => {
  it('has the setting, the three functions and the definer-only policy', async () => {
    const s = await db.query("SELECT 1 FROM settings WHERE key = 'finance.rates'");
    expect(s.rowCount).toBe(1);
    const f = await db.query("SELECT proname FROM pg_proc WHERE proname IN ('finance_rates_json', 'admin_set_finance_rates', 'time_cost_by_site') ORDER BY 1");
    expect(f.rows.map((x) => x.proname)).toEqual(['admin_set_finance_rates', 'finance_rates_json', 'time_cost_by_site']);
    // 1850 drops the redundant policy when pmis_definer bypasses RLS (it does: 002_region_rls.sql), and leaves it otherwise
    const bypass = (await db.query("SELECT rolbypassrls FROM pg_roles WHERE rolname = 'pmis_definer'")).rows[0].rolbypassrls as boolean;
    const p = await db.query("SELECT qual FROM pg_policies WHERE tablename = 'time_entries' AND policyname = 'rls_cost_totals'");
    if (bypass) expect(p.rowCount).toBe(0);
    else expect(p.rows[0].qual).toContain('pmis_definer');
  });
  it('a plain user cannot read the rates', async () => {
    await db.query('BEGIN');
    await beginAs(db, userId);
    await db.query('SAVEPOINT s');
    await expect(db.query('SELECT finance_rates_json()')).rejects.toThrow();
    await db.query('ROLLBACK');
  });
  it('an admin saves a rate, an unknown role is refused, and the totals of an unknown site are empty', async () => {
    const role = (await db.query('SELECT code FROM roles ORDER BY code LIMIT 1')).rows[0].code as string;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const ok = await db.query('SELECT admin_set_finance_rates($1::jsonb, $2, NULL) AS j', [JSON.stringify({ rates: [{ role, hourly: 45, active: true }] }), 'price time']);
    expect(ok.rows[0].j.rates[0].hourly).toBe(45);
    await db.query('SAVEPOINT s');
    await expect(db.query('SELECT admin_set_finance_rates($1::jsonb, $2, NULL)', [JSON.stringify({ rates: [{ role: 'no-such-role', hourly: 1 }] }), 'price time'])).rejects.toThrow(/validation/i);
    await db.query('ROLLBACK TO s');
    const t = await db.query("SELECT time_cost_by_site(ARRAY['11111111-1111-4111-8111-111111111111'::uuid], '2000-01-01', current_date) AS j");
    expect(t.rows[0].j).toEqual([]);
    await db.query('ROLLBACK');
  });

  describe('with entries of three people', () => {
    let appDb: AppClient;
    let a: string;
    let b: string;
    let roleA: string;
    let site: string;
    let task: string;
    beforeAll(async () => {
      appDb = new AppClient({ connectionString: process.env.TEST_DATABASE_URL });
      await appDb.connect();
      a = (await makeUser(db, { status: 'active' })).id;
      b = (await makeUser(db, { status: 'active' })).id;
      const ra = await newRole(db);
      const rb = await newRole(db);
      await addAssignment(db, a, { roleId: ra });
      await addAssignment(db, b, { roleId: rb });
      roleA = (await db.query('SELECT code FROM roles WHERE id = $1', [ra])).rows[0].code as string;
      const s = await makeSite(db, 5);
      site = s.id;
      task = await makeTask(db, s, 'A1', 'entry');
      for (const [u, m] of [[a, 90], [b, 30], [adminId, 60]] as [string, number][]) {
        await db.query(
          `INSERT INTO time_entries (person_id, task_id, region_id, day, minutes) VALUES ($1, $2, 5, current_date, $3)`,
          [u, task, m],
        );
      }
      await db.query(`UPDATE settings SET value = $1::json WHERE key = 'finance.rates'`, [JSON.stringify({ rates: [{ role: roleA, hourly: 40, active: true }] })]);
    });
    afterAll(async () => {
      await db.query(`UPDATE settings SET value = '{"rates": []}'::json WHERE key = 'finance.rates'`);
      await appDb.end();
    });

    it('a person and an admin on the application role each read only their own time entries', async () => {
      for (const [who, n] of [[a, 1], [b, 1], [adminId, 1]] as [string, number][]) {
        await appDb.query('BEGIN');
        try {
          await beginAs(appDb, who);
          const r = await appDb.query('SELECT person_id FROM time_entries WHERE task_id = $1', [task]);
          expect(r.rowCount).toBe(n);
          expect(r.rows.every((x) => x.person_id === who)).toBe(true);
        } finally {
          await appDb.query('ROLLBACK');
        }
      }
    });

    it('the totals are identical with and without the dropped policy (1850)', async () => {
      const totals = async (withPolicy: boolean) => {
        await db.query('BEGIN');
        try {
          if (withPolicy) await db.query("CREATE POLICY rls_cost_totals ON time_entries FOR SELECT USING (current_user = 'pmis_definer')");
          await beginAs(db, adminId);
          const r = await db.query('SELECT time_cost_by_site(ARRAY[$1::uuid], current_date - 1, current_date + 1) AS j', [site]);
          return r.rows[0].j as unknown;
        } finally {
          await db.query('ROLLBACK');
        }
      };
      const without = await totals(false);
      const withIt = await totals(true);
      expect(without).toEqual(withIt);
      expect(without).toMatchObject([{ site_id: site, hours: 3, cost: 60, unpriced_hours: 1.5 }]);
    });

    it('the totals carry exactly site_id, hours, cost and unpriced_hours, and price only the person with a rate', async () => {
      await appDb.query('BEGIN');
      try {
        await beginAs(appDb, adminId);
        const r = await appDb.query('SELECT time_cost_by_site(ARRAY[$1::uuid], current_date - 1, current_date + 1) AS j', [site]);
        const rows = r.rows[0].j as Record<string, unknown>[];
        expect(rows).toHaveLength(1);
        expect(Object.keys(rows[0]!).sort()).toEqual(['cost', 'hours', 'site_id', 'unpriced_hours']);
        expect(rows[0]).toMatchObject({ site_id: site, hours: 3, cost: 60, unpriced_hours: 1.5 });
      } finally {
        await appDb.query('ROLLBACK');
      }
    });
  });
});
