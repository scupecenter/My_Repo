import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** 4264 / 906 / 9336: the SAML session proof (auth_session_create 'saml'), the gated replay mark and the safer link rules. */
let db: PgClient;
let admin: { id: string };
beforeAll(async () => {
  db = await superDb();
  admin = await makeUser(db, { assigned: true });
});
afterAll(async () => {
  await db.end();
});

const CERT = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
const TOKEN = 'e'.repeat(64);
const CSRF = 'c'.repeat(43);

/** Runs fn in a transaction that is always rolled back. */
const inTx = async <T>(fn: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    return await fn();
  } finally {
    await db.query('ROLLBACK');
  }
};

const idp = async (domains: string[] = ['corp.example'], jit = false): Promise<string> => {
  const r = await db.query(
    `INSERT INTO saml_idps (entity_id, label, sso_url, certificate, allowed_domains, jit_provision, created_by)
     VALUES ($1, 'Test IdP', 'https://idp.example.invalid/sso', $2, $3::text[], $4, $5) RETURNING id`,
    [`https://idp.example.invalid/${Math.random().toString(36).slice(2)}`, CERT, domains, jit, admin.id]);
  return r.rows[0].id as string;
};

describe('SAML session proof and callback door', () => {
  it('saml_assertion_seen opens only inside the signed saml_callback context', async () => {
    const id = await idp();
    await inTx(async () => {
      await expect(db.query('SELECT saml_assertion_seen($1::uuid,$2,now() + interval \'5 minutes\',$3)', [id, 'a1', 's1'])).rejects.toThrow(/saml callback context required/);
    });
    await inTx(async () => {
      await beginAs(db, null, { via: 'job', jobName: 'oidc_callback' });
      await expect(db.query('SELECT saml_assertion_seen($1::uuid,$2,now() + interval \'5 minutes\',$3)', [id, 'a1', 's1'])).rejects.toThrow(/saml callback context required/);
    });
    await inTx(async () => {
      await beginAs(db, null, { via: 'job', jobName: 'saml_callback' });
      expect((await db.query('SELECT saml_assertion_seen($1::uuid,$2,now() + interval \'5 minutes\',$3) AS s', [id, 'a1', 's1'])).rows[0].s).toBe(false);
      expect((await db.query('SELECT saml_assertion_seen($1::uuid,$2,now() + interval \'5 minutes\',$3) AS s', [id, 'a1', 's1'])).rows[0].s).toBe(true);
    });
  });

  it('a linked user gets a session with a fresh assertion for the same subject, in the same transaction as the link; another subject or none is refused', async () => {
    const id = await idp();
    const u = await makeUser(db, { assigned: true });
    await db.query('UPDATE users SET saml_idp_id = $2, saml_subject = $3 WHERE id = $1', [u.id, id, 'sub-ok']);
    const mint = () => db.query(`SELECT auth_session_create($1::uuid, $2, 'saml'::"AuthMethod", $3, NULL, 'test') AS s`, [u.id, TOKEN, CSRF]);
    await inTx(async () => {
      await beginAs(db, u.id);
      await expect(mint()).rejects.toThrow(/no recent successful sign-in/);
    });
    await inTx(async () => {
      await beginAs(db, null, { via: 'job', jobName: 'saml_callback' });
      await db.query('SELECT saml_assertion_seen($1::uuid,$2,now() + interval \'5 minutes\',$3)', [id, 'a-other', 'sub-other']);
      await beginAs(db, u.id);
      await expect(mint()).rejects.toThrow(/no recent successful sign-in/);
    });
    await inTx(async () => {
      await beginAs(db, null, { via: 'job', jobName: 'saml_callback' });
      await db.query('SELECT saml_assertion_seen($1::uuid,$2,now() + interval \'5 minutes\',$3)', [id, 'a-ok', 'sub-ok']);
      const linked = await db.query('SELECT saml_link_user($1::uuid,$2,$3,$4,$5) AS id', [id, 'sub-ok', u.email, 'U', false]);
      expect(linked.rows[0].id).toBe(u.id);
      await beginAs(db, u.id);
      expect((await mint()).rowCount).toBe(1);
    });
    expect((await db.query('SELECT 1 FROM user_sessions WHERE token_hash = $1', [TOKEN])).rowCount).toBe(0);
  });

  it('a System Admin never signs in by SAML: refused by the link, by the subject branch and by the session', async () => {
    const id = await idp();
    const sys = await makeAdmin(db);
    await db.query('UPDATE users SET saml_idp_id = $2, saml_subject = $3 WHERE id = $1', [sys.id, id, 'sub-sys']);
    expect((await db.query('SELECT app_user_is_system_admin($1::uuid) AS a', [sys.id])).rows[0].a).toBe(true);
    await inTx(async () => {
      await beginAs(db, null, { via: 'job', jobName: 'saml_callback' });
      await db.query('SELECT saml_assertion_seen($1::uuid,$2,now() + interval \'5 minutes\',$3)', [id, 'a-sys', 'sub-sys']);
      await db.query('SAVEPOINT s1');
      await expect(db.query('SELECT saml_link_user($1::uuid,$2,$3,$4,$5)', [id, 'sub-sys', sys.email, 'S', false])).rejects.toThrow(/System Admin/);
      await db.query('ROLLBACK TO SAVEPOINT s1');
      await beginAs(db, sys.id);
      await expect(db.query(`SELECT auth_session_create($1::uuid, $2, 'saml'::"AuthMethod", $3, NULL, 'test')`, [sys.id, TOKEN, CSRF])).rejects.toThrow(/System Admin/);
    });
  });

  it('just-in-time provisioning fails closed with an empty domain list, and a soft-deleted account is never linked', async () => {
    const open = await idp([], true);
    const dom = await idp(['corp.example'], true);
    await inTx(async () => {
      await beginAs(db, null, { via: 'job', jobName: 'saml_callback' });
      await db.query('SELECT saml_assertion_seen($1::uuid,$2,now() + interval \'5 minutes\',$3)', [open, 'a-jit', 'sub-jit']);
      await expect(db.query('SELECT saml_link_user($1::uuid,$2,$3,$4,$5)', [open, 'sub-jit', 'new.person@corp.example', 'N', true])).rejects.toThrow(/empty domain list never provisions/);
    });
    const gone = await makeUser(db, { assigned: true });
    await db.query('UPDATE users SET deleted_at = now(), status = \'disabled\', saml_idp_id = $2, saml_subject = $3, saml_link_allowed = true WHERE id = $1', [gone.id, dom, 'sub-gone']);
    await inTx(async () => {
      await beginAs(db, null, { via: 'job', jobName: 'saml_callback' });
      await db.query('SELECT saml_assertion_seen($1::uuid,$2,now() + interval \'5 minutes\',$3)', [dom, 'a-gone', 'sub-gone']);
      // no live account for the subject and none by that email: not linked (no JIT here), so it is "no account"
      await expect(db.query('SELECT saml_link_user($1::uuid,$2,$3,$4,$5)', [dom, 'sub-gone', gone.email, 'G', false])).rejects.toThrow(/No account for this identity/);
    });
  });
});
