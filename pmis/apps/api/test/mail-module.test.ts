import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 2200 (M5): the company mailbox module. The guarded setting mail.module is OFF by default and changes only through
 * admin_set_mail_module (System Admin, reason, step-up, If-Match, audit); while off, the account doors refuse with mail_off; the
 * guarded key refuses a direct UPDATE. With the module on, mail_account_save validates the provider and the address and keeps one
 * mailbox per employee.
 */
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

const step = { stepupUntil: new Date(Date.now() + 10 * 60 * 1000) };
const setModule = (enabled: boolean | null, reason: string | null = 'turn on the mailbox', version: number | null = null) =>
  db.query('SELECT admin_set_mail_module($1::boolean, $2, $3::int) AS j', [enabled, reason, version]);

describe('mail module (2200)', () => {
  it('is off by default, the doors refuse, and the switch needs reason, step-up and version', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId, step);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    expect((await db.query('SELECT mail_module_enabled() AS x')).rows[0]!.x).toBe(false);
    await fails(() => db.query('SELECT mail_my_account() AS j'), /mail_off/i);
    await fails(() => db.query(`SELECT mail_account_save('imap', 'a@b.c', 'A', '{}'::jsonb) AS j`), /mail_off/i);
    await fails(() => setModule(true, null), /reason/i);
    await db.query('SAVEPOINT g');
    await db.query('SET LOCAL ROLE pmis_app');
    await expect(db.query(`UPDATE settings SET value = '{"enabled": true}'::jsonb WHERE key = 'mail.module'`)).rejects.toThrow(/guard|protected|function|permission denied/i);
    await db.query('ROLLBACK TO g');
    const v = (await db.query(`SELECT coalesce((value ->> 'version')::int, 0) AS v FROM settings WHERE key = 'mail.module'`)).rows[0]!.v as number;
    await fails(() => setModule(true, 'turn on mail', v + 99), /precondition/i);
    await db.query('ROLLBACK');
  });

  it('needs the step-up, then validates the account fields', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query('SAVEPOINT s');
    await expect(setModule(true)).rejects.toThrow(/step_up/i);
    await db.query('ROLLBACK TO s');
    await beginAs(db, adminId, step);
    const v = (await db.query(`SELECT coalesce((value ->> 'version')::int, 0) AS v FROM settings WHERE key = 'mail.module'`)).rows[0]!.v as number;
    const on = await setModule(true, 'turn on the mailbox', v);
    expect((on.rows[0]!.j as { enabled: boolean }).enabled).toBe(true);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s2'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s2'); };
    await fails(() => db.query(`SELECT mail_account_save('pigeon', 'a@b.c', 'A', '{}'::jsonb) AS j`), /validation|invalid/i);
    await fails(() => db.query(`SELECT mail_account_save('imap', 'not-an-address', 'A', '{}'::jsonb) AS j`), /validation|invalid/i);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'mail_module_update'`);
    expect(audit.rows[0]!.n).toBeGreaterThanOrEqual(1);
    await db.query('ROLLBACK');
  });

  it('refuses a user who is not an admin', async () => {
    await db.query('BEGIN');
    await beginAs(db, userId, step);
    await db.query('SAVEPOINT s');
    await expect(setModule(true)).rejects.toThrow();
    await db.query('ROLLBACK TO s');
    await db.query('ROLLBACK');
  });
});
