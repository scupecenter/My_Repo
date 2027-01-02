import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/** CORE-06: packs merge, audit per key, undo refuses drift, full coverage. */
let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });
async function inTx<T>(run: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try { return await run(); } finally { await db.query('ROLLBACK'); }
}

async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await db.query('SAVEPOINT refused');
  await db.query('SET LOCAL ROLE sham_app');
  await expect(run()).rejects.toThrow(re);
  await db.query('ROLLBACK TO SAVEPOINT refused');
  await db.query('RESET ROLE');
}
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await db.query('SAVEPOINT as_app');
  await db.query('SET LOCAL ROLE sham_app');
  try {
    const out = await run();
    await db.query('RELEASE SAVEPOINT as_app');
    await db.query('RESET ROLE');
    return out;
  } catch (e) {
    // Roll back first: resetting the role inside the aborted transaction
    // would mask the real refusal with 'current transaction is aborted'.
    await db.query('ROLLBACK TO SAVEPOINT as_app');
    await db.query('RESET ROLE');
    throw e;
  }
}

describe('CORE-06 activation packs', () => {
  it('apply keeps other fields and writes one audit row per key; undo refuses drift', async () => {
    await inTx(async () => {
      await db.query(`UPDATE settings SET value='{"enabled":false,"rules":[{"id":"r1"}]}'::jsonb WHERE key='ehs.ptw'`);
      await beginAs(db, admin.user.id, {});
      const applied = await asApp(async () => (await db.query(`SELECT activation_pack_apply('hse','core06 test apply') AS j`)).rows[0].j);
      const val = (await db.query(`SELECT value FROM settings WHERE key='ehs.ptw'`)).rows[0].value;
      expect(val.enabled).toBe(true);
      expect(val.rules).toEqual([{ id: 'r1' }]);
      // Required fields missing from the stored value come from the
      // registry default, so schema validation passes (ehs.ptw requires
      // require_separation and max_validity_days).
      expect(val.require_separation).toBe(true);
      expect(val.max_validity_days).toBe(7);
      const audits = (await db.query(
        `SELECT count(*)::int AS n FROM audit_log WHERE action='setting_update' AND entity_id='ehs.ptw'`)).rows[0].n;
      expect(audits).toBeGreaterThanOrEqual(1);
      await db.query(`UPDATE settings SET value=value||'{"enabled":false}'::jsonb WHERE key='ehs.ptw'`);
      await expectRefused(() => db.query(`SELECT activation_pack_undo($1::uuid,'core06 test undo')`, [applied.run_id]), /changed since apply/);
    });
  });
  it('every shipped-off key is in a pack or the manual list, with requires and test door', async () => {
    await inTx(async () => {
      await beginAs(db, admin.user.id, {});
      const cov = await asApp(async () => (await db.query(`SELECT activation_coverage_json() AS j`)).rows[0].j);
      expect(cov.uncovered).toEqual([]);
      expect(cov.in_pack + cov.manual).toBe(cov.off_keys);
      const missing = (await db.query(
        `SELECT count(*)::int AS n FROM settings_registry
          WHERE (default_value='false'::jsonb OR coalesce((default_value->>'enabled')::boolean,true)=false)
            AND (test_door IS NULL OR requires='{}'::jsonb)`)).rows[0].n;
      expect(missing).toBe(0);
      const preview = await asApp(async () => (await db.query(`SELECT activation_pack_preview('om') AS j`)).rows[0].j);
      expect(Array.isArray(preview.manual)).toBe(true);
    });
  });
});
