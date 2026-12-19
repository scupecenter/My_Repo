import { Client as PgClient } from 'pg';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { beginAs, makeUser, startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/** Passkey doors (migration 0294), straight against the database: off by default, single-use challenge, atomic counter, revoke never deletes, admin recovery, KEEP in reset plan. */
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
    expect((await db.query(`SELECT value FROM settings WHERE key = 'security.passkeys'`)).rows[0].value).toEqual({ enabled: false });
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
});

describe('passkey last-step refusal (9561)', () => {
  const CRED2 = 'C'.repeat(22), KEY2 = 'D'.repeat(40);

  it('an enforced-two-step account with no enrolled authenticator cannot remove its last passkey; a second passkey or an enrolled code frees it; the admin recovery always works', async () => {
    const u = await makeUser(db, { assigned: true });
    const adm = admin.user;
    await tx(async (c) => {
      await beginAs(c, adm.id);
      await c.query(`SELECT admin_set_passkeys(true, 'Owner decision for the test', NULL)`);
      await beginAs(c, u.id);
      const one = (await c.query(`SELECT passkey_add($1, $2, 0, '{}', 'singleDevice', false, 'Phone') AS r`, [CRED, KEY])).rows[0].r;
      // two-step enforced, no authenticator enrolled, one passkey: the removal is refused and leaves no trace
      await c.query(`INSERT INTO user_totp (user_id, required, set_by) VALUES ($1, true, $2)`, [u.id, adm.id]);
      await expect(c.query(`SELECT passkey_revoke($1::uuid)`, [one.id])).rejects.toMatchObject({ code: 'P0001' });
      expect((await c.query(`SELECT count(*)::int AS n FROM auth_passkey WHERE user_id = $1 AND revoked_at IS NULL`, [u.id])).rows[0].n).toBe(1);
      // a second passkey frees the removal of the first
      const two = (await c.query(`SELECT passkey_add($1, $2, 0, '{}', 'singleDevice', false, 'Key') AS r`, [CRED2, KEY2])).rows[0].r;
      expect((await c.query(`SELECT passkey_revoke($1::uuid) AS r`, [one.id])).rows[0].r).toBe(true);
      // the last one again refuses, until an authenticator is enrolled
      await expect(c.query(`SELECT passkey_revoke($1::uuid)`, [two.id])).rejects.toMatchObject({ code: 'P0001' });
      await c.query(`UPDATE user_totp SET secret_enc = 'enc', enrolled_at = now() WHERE user_id = $1`, [u.id]);
      expect((await c.query(`SELECT passkey_revoke($1::uuid) AS r`, [two.id])).rows[0].r).toBe(true);
    });
    // the admin recovery path never refuses (fresh user in the refused state)
    const w = await makeUser(db, { assigned: true });
    await tx(async (c) => {
      await beginAs(c, admin.user.id);
      await c.query(`SELECT admin_set_passkeys(true, 'Owner decision for the test', NULL)`);
      await beginAs(c, w.id);
      await c.query(`SELECT passkey_add($1, $2, 0, '{}', 'singleDevice', false, 'Phone')`, [CRED, KEY]);
      await c.query(`INSERT INTO user_totp (user_id, required, set_by) VALUES ($1, true, $2)`, [w.id, admin.user.id]);
      await beginAs(c, admin.user.id);
      expect((await c.query(`SELECT admin_passkey_revoke($1::uuid, 'Lost device, owner asked') AS n`, [w.id])).rows[0].n).toBe(1);
    });
  });
});

describe('passkey policy, grant doors and narrowed RLS (12522 gap repair)', () => {
  it('the policy is declared in the registry and reads with the safe defaults', async () => {
    const reg = await db.query(`SELECT owner_door, screen, scopes FROM settings_registry WHERE key = 'security.passkey_policy'`);
    expect(reg.rows[0]).toMatchObject({ owner_door: 'admin_set_passkey_policy', screen: '/settings/passkeys', scopes: ['global'] });
    await tx(async (c) => {
      await beginAs(c, admin.user.id);
      const st = (await c.query('SELECT passkey_policy_state() AS r')).rows[0].r;
      expect(st).toMatchObject({
        discoverable_enabled: true, require_user_verification: true, stepup_signing_seconds: 120,
        high_assurance_purposes: ['signing'], notify_on_revoke: true, notify_on_clone: true,
      });
      expect(Array.isArray(st.audit_trail)).toBe(true);
    });
  });

  it('the application role holds no direct grant on the grants table and no wide select policy remains', async () => {
    const g = await db.query(`SELECT has_table_privilege('pmis_app', 'public.passkey_stepup_grants', 'SELECT') AS sel,
      has_table_privilege('pmis_app', 'public.passkey_stepup_grants', 'INSERT') AS ins,
      has_table_privilege('pmis_app', 'public.passkey_stepup_grants', 'UPDATE') AS upd`);
    expect(g.rows[0]).toEqual({ sel: false, ins: false, upd: false });
    const pol = await db.query(`SELECT policyname, qual FROM pg_policies WHERE tablename = 'passkey_stepup_grants'`);
    expect(pol.rows.map((r: { policyname: string }) => r.policyname)).not.toContain('rls_select');
    expect(pol.rows.map((r: { policyname: string }) => r.policyname)).toContain('rls_definer');
  });

  it('a grant is minted and consumed once through the doors, and removal ends unused grants', async () => {
    const u = await makeUser(db, { assigned: true });
    await tx(async (c) => {
      await beginAs(c, admin.user.id);
      await c.query(`SELECT admin_set_passkeys(true, 'Owner decision for the test', NULL)`);
      await beginAs(c, u.id);
      await c.query(`SELECT passkey_add($1, $2, 0, '{}', 'singleDevice', false, 'Phone')`, [CRED, KEY]);
      const hash = 'd'.repeat(64);
      const grant = (await c.query(`SELECT passkey_stepup_grant_create('signing', $1, $2, 120) AS r`, [hash, CRED])).rows[0].r;
      expect(grant.grant_id).toBeTruthy();
      // wrong context does not consume it; the bound context consumes it exactly once
      expect((await c.query(`SELECT passkey_stepup_grant_consume($1::uuid, 'signing', $2) AS ok`, [grant.grant_id, 'e'.repeat(64)])).rows[0].ok).toBe(false);
      expect((await c.query(`SELECT passkey_stepup_grant_consume($1::uuid, 'signing', $2) AS ok`, [grant.grant_id, hash])).rows[0].ok).toBe(true);
      expect((await c.query(`SELECT passkey_stepup_grant_consume($1::uuid, 'signing', $2) AS ok`, [grant.grant_id, hash])).rows[0].ok).toBe(false);
      // a second grant dies with the passkey removal cleanup door
      const grant2 = (await c.query(`SELECT passkey_stepup_grant_create('signing', $1, $2, 120) AS r`, [hash, CRED])).rows[0].r;
      expect((await c.query(`SELECT passkey_stepup_grants_revoke($1::uuid) AS n`, [u.id])).rows[0].n).toBe(1);
      expect((await c.query(`SELECT passkey_stepup_grant_consume($1::uuid, 'signing', $2) AS ok`, [grant2.grant_id, hash])).rows[0].ok).toBe(false);
      // asking for 900 seconds still gets the stored policy window (the safe default is 120)
      const capped = (await c.query(`SELECT passkey_stepup_grant_create('signing', $1, $2, 900) AS r`, [hash, CRED])).rows[0].r;
      expect(new Date(capped.expires_at).getTime() - Date.now()).toBeLessThanOrEqual(121_000);
      expect(new Date(capped.expires_at).getTime() - Date.now()).toBeGreaterThan(0);
      // another holder cannot mint for a credential that is not theirs
      const v = await makeUser(db, { assigned: true });
      await beginAs(c, v.id);
      await expect(c.query(`SELECT passkey_stepup_grant_create('signing', $1, $2, 120)`, [hash, CRED])).rejects.toMatchObject({ code: '42501' });
    });
  });
});
