import { Client as PgClient } from 'pg';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { beginAs, makeUser, startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/** Passkey doors (migration 0294), straight against the database: off by default, single-use challenge, atomic counter, revoke never deletes, admin recovery, KEEP in reset plan.
 * The base URL is a setting too (migration 9634): the stored address first, APP_BASE_URL second. */
let db: Pg;
let app: NestExpressApplication;
let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

const CRED = 'A'.repeat(22), KEY = 'B'.repeat(40);
async function tx(fn: (c: PgClient) => Promise<void>): Promise<void> {
  const c = new PgClient({ connectionString: process.env.TEST_DATABASE_URL });
  await c.connect();
  try { await c.query('BEGIN'); await fn(c); } finally { await c.query('ROLLBACK'); await c.end(); }
}

describe('passkey doors', () => {
  it('is off by default: no creds, no challenge, no add; the setting row exists and reads false', async () => {
    const u = await makeUser(db, { assigned: true });
    expect((await db.query(`SELECT value FROM settings WHERE key = 'security.passkeys'`)).rows[0].value).toEqual({ enabled: false, base_url: null });
    await tx(async (c) => {
      await beginAs(c, u.id);
      expect((await c.query('SELECT * FROM auth_passkey_creds($1::uuid)', [u.id])).rowCount).toBe(0);
      await c.query('SAVEPOINT s');
      await expect(c.query(`SELECT auth_passkey_challenge_create($1::uuid, $2, 'register')`, [u.id, 'a'.repeat(64)])).rejects.toMatchObject({ code: '42501' });
      await c.query('ROLLBACK TO s');
      await expect(c.query(`SELECT passkey_add($1, $2, 0, '{}', 'singleDevice', false, 'Phone')`, [CRED, KEY])).rejects.toBeTruthy();
    });
  });

  it('a user cannot act for another user', async () => {
    const u = await makeUser(db, { assigned: true }), v = await makeUser(db, { assigned: true });
    await tx(async (c) => {
      await beginAs(c, u.id);
      await expect(c.query('SELECT * FROM auth_passkey_creds($1::uuid)', [v.id])).rejects.toMatchObject({ code: '42501' });
    });
  });

  it('enabled: add, single-use challenge, atomic counter, revoke keeps the row, admin revoke, and the audit rows', async () => {
    const u = await makeUser(db, { assigned: true });
    const adm = admin.user;
    await tx(async (c) => {
      await beginAs(c, adm.id);
      await c.query(`SELECT admin_set_passkeys(true, 'Owner decision for the test', NULL)`);
      await c.query('SAVEPOINT d');
      await expect(c.query(`SELECT admin_set_passkeys(true, 'Owner decision for the test', NULL)`)).rejects.toBeTruthy();
      await c.query('ROLLBACK TO d');
      await beginAs(c, u.id);
      const h = 'c'.repeat(64);
      await c.query(`SELECT auth_passkey_challenge_create($1::uuid, $2, 'authenticate')`, [u.id, h]);
      expect((await c.query(`SELECT auth_passkey_challenge_take($1::uuid, $2, 'register') AS ok`, [u.id, h])).rows[0].ok).toBe(false);
      expect((await c.query(`SELECT auth_passkey_challenge_take($1::uuid, $2, 'authenticate') AS ok`, [u.id, h])).rows[0].ok).toBe(true);
      expect((await c.query(`SELECT auth_passkey_challenge_take($1::uuid, $2, 'authenticate') AS ok`, [u.id, h])).rows[0].ok).toBe(false); // replay
      const added = (await c.query(`SELECT passkey_add($1, $2, 0, '{internal}', 'multiDevice', true, 'Phone') AS r`, [CRED, KEY])).rows[0].r;
      expect(added).toMatchObject({ label: 'Phone', device_type: 'multiDevice' });
      expect(JSON.stringify(added)).not.toContain(KEY);
      expect((await c.query('SELECT * FROM auth_passkey_creds($1::uuid)', [u.id])).rows[0]).toMatchObject({ credential_id: CRED, public_key: KEY });
      // outside a pending two-step sign-in of an account with two-step verification, a passkey proves nothing (the counter logic is covered in passkeys.test.ts)
      expect((await c.query(`SELECT auth_passkey_used($1::uuid, $2, 5) AS r`, [u.id, CRED])).rows[0].r).toBe('refused');
      expect((await c.query(`SELECT sign_count FROM auth_passkey WHERE credential_id = $1`, [CRED])).rows[0].sign_count).toBe('0');
      // someone else cannot revoke it; the admin can, the row stays
      await beginAs(c, adm.id);
      expect((await c.query(`SELECT passkey_revoke($1::uuid) AS r`, [added.id])).rows[0].r).toBe(false);
      await expect(c.query(`SELECT admin_passkey_revoke($1::uuid, 'ab')`, [u.id])).rejects.toBeTruthy();
    });
    await tx(async (c) => {
      await beginAs(c, adm.id);
      await c.query(`SELECT admin_set_passkeys(true, 'Owner decision for the test', NULL)`);
      await beginAs(c, u.id);
      await c.query(`SELECT passkey_add($1, $2, 0, '{}', 'singleDevice', false, 'Key')`, [CRED, KEY]);
      await beginAs(c, adm.id);
      expect((await c.query(`SELECT admin_passkey_revoke($1::uuid, 'Lost device, owner asked') AS n`, [u.id])).rows[0].n).toBe(1);
      expect((await c.query(`SELECT count(*)::int AS n FROM auth_passkey WHERE user_id = $1 AND revoked_at IS NOT NULL`, [u.id])).rows[0].n).toBe(1);
      await beginAs(c, u.id);
      expect((await c.query('SELECT * FROM auth_passkey_creds($1::uuid)', [u.id])).rowCount).toBe(0);
      const a = await c.query(`SELECT action FROM audit_log WHERE entity_id = $1 `, [u.id]);
      expect(a.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['passkey_added', 'passkeys_revoked_by_admin']));
    });
  });

  it('both tables are in the data reset plan and the reset role can read them', async () => {
    const r = await db.query(`SELECT pg_get_functiondef('public.data_reset_plan()'::regprocedure) AS d`);
    expect(r.rows[0].d).toContain('auth_passkey_challenge');
    const g = await db.query(`SELECT has_table_privilege('sham_reset_owner', 'public.auth_passkey', 'SELECT') AS a, has_table_privilege('sham_reset_owner', 'public.auth_passkey_challenge', 'UPDATE') AS b`);
    expect(g.rows[0]).toEqual({ a: true, b: true });
  });

  it('the base URL is a setting (9634): refused when unusable, stored when usable, cleared back to null, kept by the old three-argument call', async () => {
    const adm = admin.user;
    await tx(async (c) => {
      await beginAs(c, adm.id);
      expect((await c.query('SELECT passkey_base_url() AS u')).rows[0].u).toBeNull();
      expect((await c.query('SELECT passkey_state() AS r')).rows[0].r).toMatchObject({ enabled: false, base_url: null });
      await c.query('SAVEPOINT b');
      await expect(c.query(`SELECT admin_set_passkeys(false, 'Owner decision for the test', NULL, 'http://example.test')`)).rejects.toBeTruthy();
      await c.query('ROLLBACK TO b');
      await expect(c.query(`SELECT admin_set_passkeys(false, 'Owner decision for the test', NULL, 'not a url')`)).rejects.toBeTruthy();
      await c.query('ROLLBACK TO b');
      const saved = (await c.query(`SELECT admin_set_passkeys(false, 'Owner decision for the test', NULL, 'https://passkeys.example.test/') AS r`)).rows[0].r;
      expect(saved).toMatchObject({ enabled: false, base_url: 'https://passkeys.example.test' });
      expect((await c.query('SELECT passkey_base_url() AS u')).rows[0].u).toBe('https://passkeys.example.test');
      // saving the same switch and the same address again is refused, as before (a fresh savepoint: rolling back to b would undo the save itself)
      await c.query('SAVEPOINT c');
      await expect(c.query(`SELECT admin_set_passkeys(false, 'Owner decision for the test', NULL, 'https://passkeys.example.test')`)).rejects.toBeTruthy();
      await c.query('ROLLBACK TO c');
      // the old three-argument call keeps the stored address when it flips the switch
      const kept = (await c.query(`SELECT admin_set_passkeys(true, 'Owner decision for the test', NULL) AS r`)).rows[0].r;
      expect(kept).toMatchObject({ enabled: true, base_url: 'https://passkeys.example.test' });
      const cleared = (await c.query(`SELECT admin_set_passkeys(false, 'Owner decision for the test', NULL, NULL) AS r`)).rows[0].r;
      expect(cleared).toMatchObject({ enabled: false, base_url: null });
      expect((await c.query('SELECT passkey_base_url() AS u')).rows[0].u).toBeNull();
      const a = await c.query(`SELECT after FROM audit_log WHERE action = 'passkeys_update' AND entity_id = 'security.passkeys' ORDER BY id DESC LIMIT 1`);
      expect(a.rows[0].after).toMatchObject({ base_url: null });
    });
  });

  it('the whole setting deletes (9634): row gone, reads as never set, second delete refused, non-admin refused, audited', async () => {
    const adm = admin.user;
    const u = await makeUser(db, { assigned: true });
    await tx(async (c) => {
      await beginAs(c, adm.id);
      await c.query(`SELECT admin_set_passkeys(false, 'Owner decision for the test', NULL, 'https://passkeys.example.test')`);
      await beginAs(c, u.id);
      await c.query('SAVEPOINT x');
      await expect(c.query(`SELECT admin_delete_passkeys('Owner decision for the test', NULL)`)).rejects.toBeTruthy();
      await c.query('ROLLBACK TO x');
      await beginAs(c, adm.id);
      const gone = (await c.query(`SELECT admin_delete_passkeys('Owner decision for the test', NULL) AS r`)).rows[0].r;
      expect(gone).toMatchObject({ enabled: false, base_url: null, updated_at: null });
      expect((await c.query(`SELECT count(*)::int AS n FROM settings WHERE key = 'security.passkeys'`)).rows[0].n).toBe(0);
      expect((await c.query('SELECT passkey_base_url() AS u')).rows[0].u).toBeNull();
      await c.query('SAVEPOINT y');
      await expect(c.query(`SELECT admin_delete_passkeys('Owner decision for the test', NULL)`)).rejects.toBeTruthy();
      await c.query('ROLLBACK TO y');
      const a = await c.query(`SELECT before FROM audit_log WHERE action = 'passkeys_delete' AND entity_id = 'security.passkeys' ORDER BY id DESC LIMIT 1`);
      expect(a.rows[0].before).toMatchObject({ enabled: false, base_url: 'https://passkeys.example.test' });
      // only a fresh explicit save creates it again, and the deleted address does not come back with it
      const again = (await c.query(`SELECT admin_set_passkeys(true, 'Owner decision for the test', NULL) AS r`)).rows[0].r;
      expect(again).toMatchObject({ enabled: true, base_url: null });
    });
  });

  it('the test-connection audit door (9634) records for a settings editor and refuses everyone else', async () => {
    const adm = admin.user;
    const u = await makeUser(db, { assigned: true });
    await tx(async (c) => {
      await beginAs(c, u.id);
      await c.query('SAVEPOINT t');
      await expect(c.query(`SELECT passkey_test_audit(false, 'private_address', 'https://10.0.0.5', NULL, 'not_checked', 'refused')`))
        .rejects.toMatchObject({ code: '42501' });
      await c.query('ROLLBACK TO t');
      await beginAs(c, adm.id);
      const r = (await c.query(`SELECT passkey_test_audit(true, 'ok', 'https://passkeys.example.test', 200, 'found', 'reachable') AS r`)).rows[0].r;
      expect(r).toEqual({ ok: true });
      const a = await c.query(`SELECT after FROM audit_log WHERE action = 'passkeys_test_connection' AND entity_id = 'security.passkeys' ORDER BY id DESC LIMIT 1`);
      expect(a.rows[0].after).toMatchObject({ ok: true, reason: 'ok', base_url: 'https://passkeys.example.test', http_status: 200, webauthn_discovery: 'found' });
    });
  });
});
