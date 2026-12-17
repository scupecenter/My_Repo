import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 4089 (G-18): the settings-guard triplet of the M-series doors. 2100 (messaging.features) and 2110 (channels.features)
 * carry the settings_guarded_keys INSERT/UPDATE/DELETE triggers; 4089 restores the same triplet for 2120 (meetings.features),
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
  it('each M-series guarded key has the exact settings_guarded_keys triplet', async () => {
    const trg = await db.query(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'settings'::regclass AND tgname LIKE 'b_settings_%features%' ORDER BY tgname`);
    const names = trg.rows.map((r) => r.tgname as string);
    for (const key of ['messaging_features', 'channels_features', 'meetings_features']) {
      expect(names).toEqual(expect.arrayContaining([`b_settings_${key}`, `b_settings_${key}_update`, `b_settings_${key}_delete`]));
    }
  });

  it('meetings.features changes only through its door: a direct write is refused, the door writes with reason, version and audit', async () => {
    // The suites share one database and the meetings suites switch the key on: start from the seeded default.
    await db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'meetings.features'`);
    await db.query('BEGIN');
    await beginAs(db, userId);
    await refuse(`SELECT admin_set_meetings_features('{"enabled": true}'::jsonb, 'switch it on for a trial', NULL)`);
    // A direct write is refused for the application role (the guard lets only the definer path and the migration role
    // write the key), even in an admin session: the settings row is visible to an admin context, so the UPDATE reaches
    // the guard trigger and is refused there. Tried as sham_app, the login application role (pmis_app is the NOLOGIN
    // alias holding the blanket grants under alias-fed grants; under a non-admin context the row is not visible at
    // all and the write silently affects 0 rows instead of being refused, which proved nothing).
    await beginAs(db, adminId);
    await refuse(`SET LOCAL ROLE sham_app; UPDATE settings SET value = '{"enabled": true}'::jsonb WHERE key = 'meetings.features'`);
    await refuse(`SET LOCAL ROLE sham_app; DELETE FROM settings WHERE key = 'meetings.features'`);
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
