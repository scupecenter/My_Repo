import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** Migration 1057: the rates setting, the totals function, and the one policy on time_entries. */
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

describe('hourly rates and labor totals (1057)', () => {
  it('has the setting, the three functions and the definer-only policy', async () => {
    const s = await db.query("SELECT 1 FROM settings WHERE key = 'finance.rates'");
    expect(s.rowCount).toBe(1);
    const f = await db.query("SELECT proname FROM pg_proc WHERE proname IN ('finance_rates_json', 'admin_set_finance_rates', 'time_cost_by_site') ORDER BY 1");
    expect(f.rows.map((x) => x.proname)).toEqual(['admin_set_finance_rates', 'finance_rates_json', 'time_cost_by_site']);
    const p = await db.query("SELECT qual FROM pg_policies WHERE tablename = 'time_entries' AND policyname = 'rls_cost_totals'");
    expect(p.rows[0].qual).toContain('pmis_definer');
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
});
