import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseXml } from '../src/auth/saml-xml';
import { assign, beginAs, delegate, grantProfile, makeAdmin, makeUser, superDb } from './helpers';

/** 9128 (P-H2, P-L2): the SAML admin doors need a System Admin, the public list hides the entity id, a System Admin is never linked by SAML. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const IDP = ['https://idp.example.invalid/h/metadata', 'H', 'https://idp.example.invalid/h/sso', null, null, 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', 'email', 'firstName', 'lastName', false, false, true, 'door test', 0, []];
const tryDoor = async (userId: string, sql: string, args: unknown[]): Promise<string> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, userId);
    await db.query(sql, args);
    return 'ok';
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.query('ROLLBACK');
  }
};

describe('SAML door checks', () => {
  it('a module admin with admin.settings edit is refused by every SAML admin door; a System Admin passes', async () => {
    const mod = await makeUser(db);
    await assign(db, mod.id);
    await grantProfile(db, mod.id, [['admin.settings', 'edit']]);
    const sys = await makeAdmin(db);
    const doors: [string, unknown[]][] = [
      ['SELECT admin_set_saml_sp($1,$2,$3,$4,$5)', ['https://sp.example.invalid/m', 'https://sp.example.invalid/acs', false, 'door test', 0]],
      ['SELECT saml_idp_delete($1::uuid,$2)', ['00000000-0000-0000-0000-000000000000', 'door test']],
      ['SELECT admin_allow_saml_link($1::uuid,$2,$3)', [sys.id, true, 'door test']],
    ];
    for (const [sql, args] of doors) {
      expect(await tryDoor(mod.id, sql, args)).toMatch(/action_forbidden|System Admin|forbidden/i);
      expect(await tryDoor(sys.id, sql, args)).not.toMatch(/System Admin can change single sign-on/);
    }
    const save = 'SELECT saml_idp_save(NULL::uuid,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)';
    expect(await tryDoor(mod.id, save, IDP)).toMatch(/forbidden|System Admin/i);
  });

  it('saml_idp_save refuses an all-regions delegate of admin.settings edit who is not a System Admin (the 9202 check holds)', async () => {
    const del = await makeUser(db);
    await delegate(db, del.id, [['admin.settings', 'edit']]);
    const save = 'SELECT saml_idp_save(NULL::uuid,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)';
    expect(await tryDoor(del.id, save, IDP)).toMatch(/Only a System Admin changes the SAML configuration/);
  });

  it('the public provider list carries no entity id', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, null, { via: 'job', jobName: 'saml_login' });
      const r = await db.query(`SELECT saml_idps_public_json() AS j`);
      for (const it of (r.rows[0].j.items as Record<string, unknown>[])) expect(Object.keys(it).sort()).toEqual(['id', 'label']);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('the pre-auth readers prove their caller in the database: a signed job context of their path, a signed-in person where they serve one, nothing else', async () => {
    const idp = '00000000-0000-0000-0000-000000000000';
    const readers: [string, unknown[], string[]][] = [
      ['SELECT saml_sp_json()', [], ['saml_login', 'saml_callback']],
      ['SELECT saml_idps_public_json()', [], ['saml_login']],
      ['SELECT saml_idp_login_json($1::uuid)', [idp], ['saml_login']],
      ['SELECT saml_idp_for_issuer($1)', ['https://idp.example.invalid/none'], ['saml_callback']],
      ['SELECT saml_local_blocked($1::uuid)', [idp], ['local_sign_in']],
      ['SELECT sso_public()', [], ['sso_login']],
    ];
    const run = async (sql: string, args: unknown[], job: string | null): Promise<string> => {
      await db.query('BEGIN');
      try {
        await beginAs(db, null, job ? { via: 'job', jobName: job } : {});
        await db.query(sql, args);
        return 'ok';
      } catch (e) {
        return (e as Error).message;
      } finally {
        await db.query('ROLLBACK');
      }
    };
    for (const [sql, args, jobs] of readers) {
      expect(await run(sql, args, null), sql).toMatch(/permission denied/);
      expect(await run(sql, args, 'oidc_callback'), sql).toMatch(/permission denied/);
      for (const j of jobs) expect(await run(sql, args, j), `${sql} ${j}`).toBe('ok');
    }
    const sys = await makeAdmin(db);
    await db.query('BEGIN');
    try {
      await beginAs(db, sys.id);
      await db.query('SELECT saml_sp_json()');
    } finally {
      await db.query('ROLLBACK');
    }
  });
});

describe('XML entity check', () => {
  it('refuses an unknown entity even after a valid one in the same text', () => {
    expect(() => parseXml('<a>x &amp; y</a>')).not.toThrow();
    expect(() => parseXml('<a>x &amp; y &foo; z</a>')).toThrow();
    expect(() => parseXml('<a b="&lt; &bar;"/>')).toThrow();
  });
});
