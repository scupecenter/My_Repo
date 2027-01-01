import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/** CORE-07: schema + owner door + bigint version on the settings save door. */
let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });
async function inTx<T>(run: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try { return await run(); } finally { await db.query('ROLLBACK'); }
}
const save = (key: string, value: unknown, version: number | null = null) =>
  db.query(`SELECT admin_save_setting($1::text,'global',NULL,NULL,NULL,$2::jsonb,'core07 test',$3::int) AS j`,
    [key, JSON.stringify(value), version]);
// Execute the door as sham_app, the role the API connects as; the
// superuser connection alone would mask a missing grant or RLS refusal.
async function saveAsApp(key: string, value: unknown, version: number | null = null) {
  await db.query('SET LOCAL ROLE sham_app');
  try { return await save(key, value, version); } finally { await db.query('RESET ROLE'); }
}
// A refused save raises and aborts the transaction; a savepoint keeps the
// surrounding test transaction usable for the next assertion.
async function expectSaveRefused(key: string, value: unknown, version: number | null = null) {
  await db.query('SAVEPOINT core07_refused');
  await db.query('SET LOCAL ROLE sham_app');
  await expect(save(key, value, version)).rejects.toThrow();
  await db.query('ROLLBACK TO SAVEPOINT core07_refused');
  await db.query('RESET ROLE');
}
describe('CORE-07 settings save door', () => {
  it('three bad saves are refused with a field path', async () => {
    await inTx(async () => {
      await beginAs(db, admin.user.id, {});
      for (const [key, value] of [
        ['security.new_device_code', { enabled: 'banana', junk: 1 }],
        ['sales.protection', { nonsense: true }],
        ['sales.protection', { enabled: false }],
      ] as const) {
        const err = (await db.query(`SELECT settings_schema_check($1::text,$2::jsonb) AS e`,
          [key, JSON.stringify(value)])).rows[0].e;
        expect(err).toBeTruthy();
        const first = Array.isArray(err) ? err[0] : err;
        expect(String(first.path ?? first.pointer ?? '')).toContain('/value');
        await expectSaveRefused(key, value);
      }
    });
  });
  it('stale version in the same second is refused (412 precondition)', async () => {
    await inTx(async () => {
      await beginAs(db, admin.user.id, {});
      const cur = (await db.query(`SELECT version FROM settings WHERE key='ui.show_confirmations'`)).rows[0];
      const v0 = cur ? Number(cur.version) : 0;
      const first = (await saveAsApp('ui.show_confirmations', 'on', v0)).rows[0].j;
      expect(Number(first.version)).toBe(v0 + 1);
      await expectSaveRefused('ui.show_confirmations', 'off', v0);
    });
  });
  it('owner-door keys refuse the general door and accept the owner flag', async () => {
    await inTx(async () => {
      await beginAs(db, admin.user.id, {});
      const row = (await db.query(
        `SELECT key, owner_door, default_value FROM settings_registry
          WHERE owner_door IS NOT NULL AND owner_door <> 'admin_save_setting'
            AND 'global' = ANY(scopes) AND default_value IS NOT NULL LIMIT 1`)).rows[0];
      expect(row).toBeTruthy();
      await expectSaveRefused(row.key, row.default_value);
      await db.query(`SELECT set_config('app.settings_owner_door',$1::text,true)`, [row.owner_door]);
      const ok = (await saveAsApp(row.key, row.default_value)).rows[0].j;
      expect(ok.key).toBe(row.key);
    });
  });
  it('no empty schema remains for a key with a shipped default', async () => {
    const n = (await db.query(
      `SELECT count(*)::int AS n FROM settings_registry
        WHERE (schema IS NULL OR schema='{}'::jsonb)
          AND default_value IS NOT NULL AND default_value <> 'null'::jsonb`)).rows[0].n;
    expect(n).toBe(0);
    // ci.gates (202612312100) shipped without a schema; the CORE-07
    // timestamp migration fills it, so the door can refuse bad shapes.
    const ci = (await db.query(
      `SELECT schema FROM settings_registry WHERE key='ci.gates'`)).rows[0];
    expect(ci).toBeTruthy();
    expect(ci.schema).toBeTruthy();
    expect(Object.keys(ci.schema).length).toBeGreaterThan(0);
    const bad = (await db.query(
      `SELECT settings_schema_check('ci.gates',$1::jsonb) AS e`,
      [JSON.stringify({ enabled: 'banana', required_contexts: 8, first_install_gates: [] })])).rows[0].e;
    expect(bad).toBeTruthy();
    const firstBad = Array.isArray(bad) ? bad[0] : bad;
    expect(String(firstBad.path ?? firstBad.pointer ?? '')).toContain('/value');
  });
});
