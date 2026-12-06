import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 2210 (M6): click-to-call and the call log, with PBX CDR import. voip.module is OFF by default and changes only
 * through admin_set_voip_module (System Admin, reason, step-up, If-Match, audit); while off, the call doors refuse with voip_off.
 * The CDR webhook stays off until an admin regenerates the token and enables it (admin_set_cdr refuses to enable without a
 * token); admin_regen_cdr_token takes only a SHA-256 hex. The guarded keys refuse a direct UPDATE.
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
const ver = async (key: string) =>
  (await db.query(`SELECT coalesce((value ->> 'version')::int, 0) AS v FROM settings WHERE key = $1`, [key])).rows[0]!.v as number;
const setModule = (enabled: boolean | null, reason: string | null = 'turn on calling', version: number | null = null) =>
  db.query('SELECT admin_set_voip_module($1::boolean, $2, $3::int) AS j', [enabled, reason, version]);

describe('voip module and call log (2210)', () => {
  it('is off by default, the doors refuse, and the switch needs reason, step-up and version', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId, step);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    expect((await db.query('SELECT voip_module_enabled() AS x')).rows[0]!.x).toBe(false);
    await fails(() => db.query('SELECT call_logs_json(NULL::uuid, NULL::text, NULL::text, 20) AS j'), /voip_off/i);
    await fails(() => setModule(true, null), /reason/i);
    const v99 = (await ver('voip.module')) + 99;
    await fails(() => setModule(true, 'turn on calling', v99), /precondition/i);
    await db.query('SAVEPOINT g');
    await db.query('SET LOCAL ROLE pmis_app');
    await expect(db.query(`UPDATE settings SET value = '{"version": 9, "enabled": true}'::jsonb WHERE key = 'voip.module'`)).rejects.toThrow(/guard|protected|function|permission denied/i);
    await db.query('ROLLBACK TO g');
    await db.query('ROLLBACK');
  });

  it('turns on with step-up, keeps CDR off until the token exists, and audits', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query('SAVEPOINT s');
    await expect(setModule(true)).rejects.toThrow(/step_up/i);
    await db.query('ROLLBACK TO s');
    await beginAs(db, adminId, step);
    const on = await setModule(true, 'turn on calling', await ver('voip.module'));
    expect((on.rows[0]!.j as { enabled: boolean }).enabled).toBe(true);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s2'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s2'); };
    await fails(() => db.query('SELECT admin_set_cdr(true, $1, $2::int) AS j', ['enable the import', 0]), /token/i);
    await fails(() => db.query('SELECT admin_regen_cdr_token($1, $2) AS j', ['not-a-hash', 'rotate']), /validation|invalid/i);
    const regen = await db.query('SELECT admin_regen_cdr_token($1, $2) AS j', ['a'.repeat(64), 'first token']);
    expect((regen.rows[0]!.j as { token_set?: boolean; enabled?: boolean }).enabled).toBe(false);
    const cdr = await db.query('SELECT admin_set_cdr(true, $1, $2::int) AS j', ['enable the import', await ver('voip.cdr')]);
    expect((cdr.rows[0]!.j as { enabled: boolean }).enabled).toBe(true);
    const audit = await db.query(`SELECT action, count(*)::int AS n FROM audit_log WHERE action IN ('voip_module_update', 'voip_cdr_update', 'voip_cdr_token_regen') GROUP BY 1`);
    const byAction = Object.fromEntries(audit.rows.map((r: { action: string; n: number }) => [r.action, r.n]));
    expect(byAction['voip_module_update']).toBeGreaterThanOrEqual(1);
    expect(byAction['voip_cdr_update']).toBeGreaterThanOrEqual(1);
    expect(byAction['voip_cdr_token_regen']).toBeGreaterThanOrEqual(1);
    await db.query('ROLLBACK');
  });

  it('refuses a user who is not a System Admin', async () => {
    await db.query('BEGIN');
    await beginAs(db, userId, step);
    await db.query('SAVEPOINT s');
    await expect(setModule(true)).rejects.toThrow();
    await db.query('ROLLBACK TO s');
    await db.query('ROLLBACK');
  });
});
