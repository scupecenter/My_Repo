import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, loggedIn, makeAdmin, makeUser, startApp, superDb, type TestUser } from './helpers';
import { makeSite } from './wf-helpers';

/** S19 stage 3 (migration 2781): the manual exchange rates - the audited writer, the rate reader (direct, inverse, cross, NULL),
 *  the append-only table, and base_totals in the budget report. The database checks run in a rolled-back transaction; the budget
 *  report runs through the app with the one rate it needs, cleaned up at the end (the table is append-only, so the cleanup
 *  disables the trigger for exactly that delete). */
let app: NestExpressApplication;
let db: PgClient;
let admin: TestUser;
let adminId: string;

const addRate = (date: string, from: string, to: string, rate: number, reason = 'test the rates') =>
  db.query('SELECT admin_add_currency_rate($1::date, $2, $3, $4, $5) AS j', [date, from, to, rate, reason]);
const rate = (from: string, to: string, date: string | null = null) =>
  db.query('SELECT currency_rate($1, $2, $3::date) AS r', [from, to, date]).then((r) => r.rows[0].r as string | null);

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await makeAdmin(db);
  adminId = admin.id;
});
afterAll(async () => {
  // remove the committed rows of the budget report test: the rate and the budgets setting go back
  await db.query(`ALTER TABLE currency_rates DISABLE TRIGGER currency_rates_no_change`).catch(() => undefined);
  await db.query(`DELETE FROM currency_rates WHERE reason IN ('base totals need the rate', 'test the rates')`).catch(() => undefined);
  await db.query(`ALTER TABLE currency_rates ENABLE TRIGGER currency_rates_no_change`).catch(() => undefined);
  await db.end();
  await app.close();
});

describe('currency rates (2781)', () => {
  it('validates: listed and different codes, rate above 0, a reason, and no date beyond tomorrow', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    await fails(() => addRate('2026-12-03', 'XXX', 'LYD', 1), /listed/i);
    await fails(() => addRate('2026-12-03', 'USD', 'LYD', 1, 'no'), /reason/i);
    await fails(() => addRate('2026-12-03', 'USD', 'USD', 1), /different/i);
    await fails(() => addRate('2026-12-03', 'USD', 'LYD', 0), /above 0|out_of_range/i);
    await fails(() => addRate('2026-12-03', 'USD', 'LYD', -2), /above 0|out_of_range/i);
    const dayAfterTomorrow = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    await fails(() => addRate(dayAfterTomorrow, 'USD', 'LYD', 1), /future/i);
    // tomorrow is allowed: timezone slack for callers ahead of UTC
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    expect((await addRate(tomorrow, 'USD', 'LYD', 9)).rowCount).toBe(1);
    await db.query('ROLLBACK');
  });

  it('reads the direct rate, the inverse, the cross through the base, 1 for the same code and NULL when nothing fits', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    expect(await rate('USD', 'USD')).toBe('1');
    expect(await rate('EUR', 'USD')).toBeNull();
    await addRate(today, 'USD', 'LYD', 4.85);
    expect(Number(await rate('USD', 'LYD'))).toBeCloseTo(4.85, 9);
    expect(Number(await rate('LYD', 'USD'))).toBeCloseTo(1 / 4.85, 9);
    // no EUR rate yet: the cross cannot be built
    expect(await rate('EUR', 'USD')).toBeNull();
    await addRate(today, 'EUR', 'LYD', 5.3);
    expect(Number(await rate('EUR', 'USD'))).toBeCloseTo(5.3 / 4.85, 9);
    // the newest row of a day wins, and a rate applies from its date on
    await addRate(yesterday, 'USD', 'LYD', 4.7);
    await addRate(today, 'USD', 'LYD', 4.9);
    expect(Number(await rate('USD', 'LYD'))).toBeCloseTo(4.9, 9);
    expect(Number(await rate('USD', 'LYD', yesterday))).toBeCloseTo(4.7, 9);
    await db.query('ROLLBACK');
  });

  it('is append only (no update, no delete) and closed to the app role', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await addRate(new Date().toISOString().slice(0, 10), 'USD', 'LYD', 5);
    await expect(db.query(`UPDATE currency_rates SET rate = 1`)).rejects.toThrow();
    await expect(db.query(`DELETE FROM currency_rates`)).rejects.toThrow();
    const sec = (await db.query(`SELECT relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'currency_rates'`)).rows[0];
    expect(sec).toEqual({ rls: true, forced: true });
    expect((await db.query(`SELECT has_table_privilege('pmis_app', 'currency_rates', 'INSERT') AS w`)).rows[0].w).toBe(false);
    expect((await db.query(`SELECT has_table_privilege('pmis_app', 'currency_rates', 'SELECT') AS r`)).rows[0].r).toBe(false);
    await db.query('ROLLBACK');
  });

  it('the budget report converts every line currency at today\'s rate, or says which rate is missing', async () => {
    const api = await loggedIn(app, admin);
    const site = await makeSite(db, 7, { prefix: 'CUR3' });
    const keep = (await db.query(`SELECT value FROM settings WHERE key = 'finance.budgets'`)).rows[0]?.value;
    const setBudgets = async (v: unknown, reason: string) => {
      await db.query('BEGIN');
      await beginAs(db, adminId);
      await db.query('SELECT admin_set_finance_budgets($1::jsonb, $2, NULL)', [JSON.stringify(v), reason]);
      await db.query('COMMIT');
    };
    try {
      await setBudgets({ currency: 'LYD', lines: [
        { scope: 'site', ref: site.id, planned: 1000 },
        { scope: 'site', ref: site.id, planned: 500, note: 'dollars', currency: 'USD' },
      ] }, 'two currencies');
      let rep = await api.call('get', '/finance-hub/budget');
      expect(rep.status).toBe(200);
      expect(rep.body.base_totals).toMatchObject({ currency: 'LYD', available: false, rate_missing: ['USD'] });
      const add = await api.call('post', '/settings/currencies/rates', { rate_date: new Date().toISOString().slice(0, 10), from: 'USD', to: 'LYD', rate: 2, reason: 'base totals need the rate' });
      expect(add.status).toBe(201);
      rep = await api.call('get', '/finance-hub/budget');
      expect(rep.status).toBe(200);
      expect(rep.body.base_totals).toMatchObject({ currency: 'LYD', available: true, rate_missing: [] });
      expect(rep.body.base_totals.site.planned).toBe(2000);   // 1000 LYD + 500 USD at 2
      expect(rep.body.by_currency.map((x: { currency: string }) => x.currency).sort()).toEqual(['LYD', 'USD']);
    } finally {
      if (keep) await setBudgets(keep, 'back to the budgets of the suite').catch(() => undefined);
    }
  });

  it('a non-admin adds no rate', async () => {
    const user = await makeUser(db);
    const api = await loggedIn(app, user);
    expect((await api.call('post', '/settings/currencies/rates', { rate_date: '2026-12-03', from: 'USD', to: 'LYD', rate: 1, reason: 'not my job' })).status).toBe(403);
  });
});
