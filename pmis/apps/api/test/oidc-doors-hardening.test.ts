import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** 9351 (review batch 4): the OIDC state doors need a signed job context; no OIDC door signs a System Admin in; binding by (issuer, subject) and the admin consent. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const HASH = 'c'.repeat(64);
const ISS = 'https://idp.example.invalid';

const run = async (job: string | null, fn: () => Promise<unknown>): Promise<string> => {
  await db.query('BEGIN');
  try {
    if (job) await beginAs(db, null, { via: 'job', jobName: job });
    await fn();
    return 'ok';
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.query('ROLLBACK');
  }
};

describe('OIDC state doors', () => {
  const create = () => db.query(`SELECT oidc_state_create($1, $2, '/my-work', NULL, NULL)`, [HASH, 'n'.repeat(32)]);
  const load = () => db.query('SELECT * FROM oidc_state_load($1)', [HASH]);
  const consume = () => db.query('SELECT oidc_state_consume($1)', [HASH]);

  it('create opens only for the start job; load and consume only for the callback job', async () => {
    expect(await run(null, create)).toMatch(/oidc start context required/);
    expect(await run('oidc_callback', create)).toMatch(/oidc start context required/);
    expect(await run('oidc_start', create)).toBe('ok');
    expect(await run(null, load)).toMatch(/oidc callback context required/);
    expect(await run('oidc_start', load)).toMatch(/oidc callback context required/);
    expect(await run('oidc_callback', load)).toBe('ok');
    expect(await run(null, consume)).toMatch(/oidc callback context required/);
    expect(await run('oidc_start', consume)).toMatch(/oidc callback context required/);
    expect(await run('oidc_callback', consume)).toBe('ok');
  });
});

describe('System Admin accounts and the OIDC doors', () => {
  it('oidc_user_upsert refuses a System Admin account even with a fresh bound state', async () => {
    const admin = await makeAdmin(db);
    const msg = await run('oidc_callback', async () => {
      await db.query(
        `INSERT INTO oidc_states (state_hash, nonce, registry_email, expires_at, used_at) VALUES ($1, $2, $3, now() + interval '10 minutes', now())`,
        ['d'.repeat(64), 'n'.repeat(32), admin.email]);
      await db.query('SELECT * FROM oidc_user_upsert($1,$2,$3,$4,$5)', [admin.email, 'A', 'sub-admin', false, ISS]);
    });
    expect(msg).toMatch(/System Admin/);
  });
});

describe('OIDC identity binding (issuer + subject) and consent', () => {
  const bound = (u: { email: string }, state: string) => db.query(
    `INSERT INTO oidc_states (state_hash, nonce, registry_email, expires_at, used_at) VALUES ($1, $2, $3, now() + interval '10 minutes', now())`,
    [state, 'n'.repeat(32), u.email]);
  const upsert = (email: string, sub: string, iss: string, create = false) => db.query('SELECT * FROM oidc_user_upsert($1,$2,$3,$4,$5)', [email, 'U', sub, create, iss]);

  it('an existing account is not linked by email without the admin consent', async () => {
    const user = await makeUser(db);
    const msg = await run('oidc_callback', async () => { await bound(user, 'e'.repeat(64)); await upsert(user.email, 'sub-1', ISS); });
    expect(msg).toMatch(/not allowed to link/);
  });

  it('with the consent it links once, binds issuer and subject, spends the consent and writes the audit row; the same identity signs in again', async () => {
    const user = await makeUser(db);
    await db.query('UPDATE users SET oidc_link_allowed = true WHERE id = $1', [user.id]);
    await db.query('BEGIN');
    try {
      await beginAs(db, null, { via: 'job', jobName: 'oidc_callback' });
      await bound(user, 'f'.repeat(64));
      const first = await upsert(user.email, 'sub-2', ISS);
      expect(first.rows[0].user_id).toBe(user.id);
      const row = (await db.query('SELECT oidc_issuer, m365_object_id, oidc_link_allowed FROM users WHERE id = $1', [user.id])).rows[0];
      expect(row).toEqual({ oidc_issuer: ISS, m365_object_id: 'sub-2', oidc_link_allowed: false });
      const audit = await db.query(`SELECT actor_id FROM audit_log WHERE action = 'oidc_link' AND entity_id = $1`, [user.id]);
      expect(audit.rows[0].actor_id).toBe(user.id);
      expect((await upsert(user.email, 'sub-2', ISS)).rows[0].user_id).toBe(user.id);
      // the same subject from another issuer is a different identity: it neither signs in nor links
      const refused = async (fn: () => Promise<unknown>): Promise<string> => {
        await db.query('SAVEPOINT s');
        try { await fn(); return 'ok'; } catch (e) { await db.query('ROLLBACK TO s'); return (e as Error).message; }
      };
      expect(await refused(() => upsert(user.email, 'sub-2', 'https://other.example.invalid'))).toMatch(/bound to another identity/);
      expect(await refused(() => upsert(user.email, 'sub-3', ISS))).toMatch(/bound to another identity/);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('a subject written by the Microsoft sync (no issuer) is not matched by an OIDC sub with the same value', async () => {
    const user = await makeUser(db);
    await db.query(`UPDATE users SET m365_object_id = 'entra-oid-1', oidc_issuer = NULL WHERE id = $1`, [user.id]);
    const msg = await run('oidc_callback', async () => { await bound(user, 'a'.repeat(64)); await upsert(user.email, 'entra-oid-1', ISS); });
    expect(msg).toMatch(/bound to another identity/);
    expect((await db.query('SELECT oidc_issuer FROM users WHERE id = $1', [user.id])).rows[0].oidc_issuer).toBeNull();
  });

  it('the admin door needs a System Admin; it refuses a System Admin account as target', async () => {
    const admin = await makeAdmin(db);
    const user = await makeUser(db);
    await db.query('BEGIN');
    try {
      await beginAs(db, user.id);
      await expect(db.query('SELECT admin_allow_oidc_link($1::uuid, true, $2)', [user.id, 'try it'])).rejects.toThrow(/Only a System Admin/);
    } finally {
      await db.query('ROLLBACK');
    }
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.id);
      await expect(db.query('SELECT admin_allow_oidc_link($1::uuid, true, $2)', [admin.id, 'try it'])).rejects.toThrow(/System Admin account cannot link/);
    } finally {
      await db.query('ROLLBACK');
    }
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.id);
      const r = await db.query('SELECT admin_allow_oidc_link($1::uuid, true, $2) AS j', [user.id, 'consent for sso']);
      expect(r.rows[0].j).toEqual({ user_id: user.id, oidc_link_allowed: true });
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
