import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 0673: the planned budgets per site and per contractor or supplier (setting finance.budgets). admin_set_finance_budgets validates every
 * line, needs a reason and an admin, rejects a stale version and a repeat of the same value, and audits the change. Nothing else is written.
 */
const REGION = 7;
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

const set = (budgets: unknown, reason: string | null = 'plan the year', version: number | null = null) =>
  db.query('SELECT admin_set_finance_budgets($1::jsonb, $2, $3::int) AS j', [JSON.stringify(budgets), reason, version]);

describe('finance budgets (0673)', () => {
  it('validates the lines, needs a reason and an admin, and audits the change', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const site = await makeSite(db, REGION, { prefix: 'FBUD' });
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ('Budget test party', 'cw_contractor', true) RETURNING id`)).rows[0].id as string;
    await fails(() => set({ currency: 'LYD', lines: [] }, null), /reason/i);
    await fails(() => set({ currency: 'lyd', lines: [] }), /validation/i);
    await fails(() => set({ currency: 'LYD', lines: [{ scope: 'site', ref: '11111111-1111-4111-8111-111111111111', planned: 1 }] }), /validation/i);
    await fails(() => set({ currency: 'LYD', lines: [{ scope: 'party', ref: party, planned: -5 }] }), /validation/i);
    await fails(() => set({ currency: 'LYD', lines: [{ scope: 'party', ref: party, planned: 1 }, { scope: 'party', ref: party, planned: 2 }] }), /validation/i);
    await fails(() => set({ currency: 'LYD', lines: [], extra: 1 }), /validation/i);
    const ok = await set({ currency: 'LYD', lines: [{ scope: 'site', ref: site.id, planned: 1000.456, note: 'year one' }, { scope: 'party', ref: party, planned: 250 }] });
    const j = ok.rows[0].j as { budgets: { lines: { planned: number }[] }; version: number };
    expect(j.budgets.lines[0]!.planned).toBe(1000.46);
    await fails(() => set({ currency: 'LYD', lines: j.budgets.lines }), /transition|already/i);
    await fails(() => set({ currency: 'LYD', lines: [] }, 'again', j.version + 99), /precondition/i);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'finance_budgets_update'`);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
    await db.query('ROLLBACK');
  });

  it('refuses a user who is not an admin', async () => {
    await db.query('BEGIN');
    await beginAs(db, userId);
    await db.query('SAVEPOINT s');
    await expect(set({ currency: 'LYD', lines: [] })).rejects.toThrow();
    await db.query('ROLLBACK TO s');
    await db.query('ROLLBACK');
  });
});
