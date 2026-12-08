import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, loggedIn, makeAdmin, startApp, superDb, type TestUser } from './helpers';
import { makeSite } from './wf-helpers';

/** S19 stage 2b (migration 2803): a currency per budget line, and the invoice Currency column. The budget report
 *  counts each invoice in its own currency and never mixes them: `totals` stays the lines in the budget currency,
 *  other currencies are only listed under the line. One line per site or contractor and currency. */
let app: NestExpressApplication;
let db: PgClient;
let admin: TestUser;
let adminId: string;

const REGION = 7;
const PREFIX = 'BLC';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await makeAdmin(db);
  adminId = admin.id;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const insert = (key: string, siteId: string, state: string, data: Record<string, unknown>) => db.query(
  `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
   VALUES (gen_random_uuid(), $1, NULL, $2, $3, false, true, $4, 1, 3, 0, $5, $6::jsonb) RETURNING id, entity_id`,
  [key, siteId, REGION, state, adminId, JSON.stringify(data)]);

describe('budget line currency (2803)', () => {
  it('counts each invoice in its own currency and never mixes them into the budget totals', async () => {
    const api = await loggedIn(app, admin);
    const site1 = await makeSite(db, REGION, { prefix: `${PREFIX}1` });
    const site2 = await makeSite(db, REGION, { prefix: `${PREFIX}2` });
    const keep = (await db.query(`SELECT value FROM settings WHERE key = 'finance.budgets'`)).rows[0]?.value;
    const setBudgets = async (v: unknown, reason: string) => {
      await db.query('BEGIN');
      await beginAs(db, adminId);
      await db.query('SELECT admin_set_finance_budgets($1::jsonb, $2, NULL)', [JSON.stringify(v), reason]);
      await db.query('COMMIT');
    };
    try {
      await setBudgets({ currency: 'LYD', lines: [
        { scope: 'site', ref: site1.id, planned: 1000 },
        { scope: 'site', ref: site2.id, planned: 500, note: 'dollars', currency: 'USD' },
      ] }, 'two currencies');
      await insert('invoices', site1.id, 'approved', { amount: 300, invoice_state: 'Sent' });
      await insert('invoices', site1.id, 'approved', { amount: 1200, currency_code: 'USD', invoice_state: 'Sent' });
      await insert('invoices', site2.id, 'approved', { amount: 1200, currency_code: 'USD', invoice_state: 'Sent' });

      const rep = await api.call('get', '/finance-hub/budget');
      expect(rep.status).toBe(200);
      const lines = rep.body.lines as { currency: string; planned: number; actual: number; invoices: number; other_currencies: { currency: string; actual: number; invoices: number }[] }[];
      const lyd = lines.find((l) => l.currency === 'LYD');
      const usd = lines.find((l) => l.currency === 'USD');
      // each line counts only the invoices of its own currency
      expect(lyd).toMatchObject({ planned: 1000, actual: 300, invoices: 1 });
      expect(usd).toMatchObject({ planned: 500, actual: 2400, invoices: 2 });
      // the LYD line lists the USD invoices of its site but never adds them
      expect(lyd?.other_currencies).toEqual([{ currency: 'USD', actual: 1200, invoices: 1 }]);
      // the totals stay the lines in the budget currency: no USD mixed in
      expect(rep.body.totals.site).toMatchObject({ planned: 1000, actual: 300 });
      const curs = (rep.body.by_currency as { currency: string }[]).map((x) => x.currency).sort();
      expect(curs).toEqual(['LYD', 'USD']);
    } finally {
      if (keep) await setBudgets(keep, 'back to the budgets of the suite').catch(() => undefined);
      await db.query(`DELETE FROM register_records WHERE register_key = 'invoices' AND site_id = ANY($1::uuid[])`, [[site1.id, site2.id]]).catch(() => undefined);
    }
  });

  it('stores a line currency, allows one line per site and currency, and refuses a bad code or a duplicate', async () => {
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}3` });
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const saved = (await db.query(`SELECT admin_set_finance_budgets($1::jsonb, $2, NULL) AS j`, [JSON.stringify({ currency: 'LYD', lines: [
      { scope: 'site', ref: site.id, planned: 10 },
      { scope: 'site', ref: site.id, planned: 20, currency: 'USD' },
    ] }), 'a usd line beside the lyd line'])).rows[0].j as { budgets: { lines: { currency?: string }[] } };
    expect(saved.budgets.lines).toHaveLength(2);
    // the same site and currency twice is a duplicate
    await expect(db.query(`SELECT admin_set_finance_budgets($1::jsonb, $2, NULL)`, [JSON.stringify({ currency: 'LYD', lines: [
      { scope: 'site', ref: site.id, planned: 10 },
      { scope: 'site', ref: site.id, planned: 30 },
    ] }), 'duplicate line'])).rejects.toThrow(/duplicate/i);
    // the code is three capitals
    await expect(db.query(`SELECT admin_set_finance_budgets($1::jsonb, $2, NULL)`, [JSON.stringify({ currency: 'LYD', lines: [{ scope: 'site', ref: site.id, planned: 10, currency: 'usd' }] }), 'bad code'])).rejects.toThrow(/invalid/i);
    await db.query('ROLLBACK');
  });
});
