import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 4089 (G-18): the settings guard of the M-series doors (messaging.features, channels.features,
 * meetings.features). Since 9999996 the per-key triplets are unified into the one central
 * settings_guarded_keys trigger reading the guarded declaration from settings_registry;
 * whose door (admin_set_meetings_features: admin, reason, If-Match version, audit) was already complete. A direct write as the
 * application role is refused; the door writes, audited. Every case runs in a transaction that is rolled back.
 */
let db: PgClient;
let adminId: string;
let userId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db)).id;
});
afterAll(async () => { await db.end(); });

const refuse = async (text: string, params?: unknown[]): Promise<void> => {
  await db.query('SAVEPOINT refuse');
  await expect(db.query(text, params)).rejects.toThrow();
  await db.query('ROLLBACK TO SAVEPOINT refuse');
};

describe('settings guard of the M-series doors (4089)', () => {
  it('each M-series guarded key is declared guarded under the one central trigger (9999996)', async () => {
    const reg = await db.query(
      `SELECT key, guarded FROM settings_registry WHERE key IN ('messaging.features','channels.features','meetings.features') ORDER BY key`);
    expect(reg.rows).toEqual([
      { key: 'channels.features', guarded: true },
      { key: 'meetings.features', guarded: true },
      { key: 'messaging.features', guarded: true },
    ]);
    const trg = await db.query(
      `SELECT tgname FROM pg_trigger tg JOIN pg_proc p ON p.oid = tg.tgfoid
        WHERE tg.tgrelid = 'settings'::regclass AND p.proname = 'settings_guarded_keys' AND NOT tg.tgisinternal
        ORDER BY tgname`);
    // The one central guard, plus the merged 9999998 ui.product_name triplet
    // executing the same function; no per-key features triplet remains.
    expect(trg.rows.map((r) => r.tgname as string)).toEqual([
      'b_settings_central_guard',
      'b_settings_ui_product_name',
      'b_settings_ui_product_name_delete',
      'b_settings_ui_product_name_update',
    ]);
  });

  it('meetings.features changes only through its door: a direct write is refused, the door writes with reason, version and audit', async () => {
    // The suites share one database and the meetings suites switch the key on: start from the seeded default.
    await db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'meetings.features'`);
    await db.query('BEGIN');
    await beginAs(db, userId);
    await refuse(`SELECT admin_set_meetings_features('{"enabled": true}'::jsonb, 'switch it on for a trial', NULL)`);
    // a direct write is refused for the application role (the guard lets only the definer path and the migration role write the key);
    // the test connection is a member of the migration role, so the write is tried as the application role, as the other guarded-key tests do
    await refuse(`SET LOCAL ROLE pmis_app; UPDATE settings SET value = '{"enabled": true}'::jsonb WHERE key = 'meetings.features'`);
    await refuse(`SET LOCAL ROLE pmis_app; DELETE FROM settings WHERE key = 'meetings.features'`);
    await db.query('ROLLBACK');

    await db.query('BEGIN');
    await beginAs(db, adminId);
    const before = await db.query(`SELECT meetings_features() AS f, settings_etag('meetings.features') AS v`);
    expect(before.rows[0].f.enabled).toBe(false);
    await refuse(`SELECT admin_set_meetings_features('{"enabled": true}'::jsonb, 'no', NULL)`);
    await refuse(`SELECT admin_set_meetings_features('{"enabled": true}'::jsonb, 'switch it on for a trial', $1)`, [before.rows[0].v + 1]);
    await db.query(`SELECT admin_set_meetings_features('{"enabled": true}'::jsonb, 'switch it on for a trial', $1)`, [before.rows[0].v]);
    expect((await db.query(`SELECT (meetings_features() ->> 'enabled')::boolean AS on`)).rows[0].on).toBe(true);
    const audit = await db.query(`SELECT action::text AS a FROM audit_log WHERE entity_type = 'setting' AND entity_id = 'meetings.features' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.a).toBe('meetings_features_update');
    await db.query('ROLLBACK');
  });
});
