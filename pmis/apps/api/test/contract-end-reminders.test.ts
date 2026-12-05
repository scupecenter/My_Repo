import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 1532: contract_and_end_reminders(). Off by default; the two keys sit inside expiry.radar. Needs a database. */
let db: PgClient;
let saved: unknown;
beforeAll(async () => {
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'expiry.radar'`)).rows[0]?.value;
});
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'expiry.radar'`, [JSON.stringify(saved)]);
  await db.end();
});

describe('contract_and_end_reminders', () => {
  it('is off by default and writes nothing', async () => {
    const v = (await db.query(`SELECT value FROM settings WHERE key = 'expiry.radar'`)).rows[0].value as Record<string, { enabled?: boolean }>;
    expect(v.contract_payments?.enabled).toBe(false);
    expect(v.delegation_ends?.enabled).toBe(false);
    const n = (await db.query('SELECT contract_and_end_reminders() AS n')).rows[0].n as number;
    expect(n).toBe(0);
  });
  it('is safe to repeat', async () => {
    await db.query('SELECT contract_and_end_reminders()');
    const again = (await db.query('SELECT contract_and_end_reminders() AS n')).rows[0].n as number;
    expect(again).toBe(0);
  });
});
