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

  it('saml_idp_save refuses an all-regions delegate of admin.settings edit who is not a System Admin (9348 keeps the 9202 check)', async () => {
    const del = await makeUser(db);
    await delegate(db, del.id, [['admin.settings', 'edit']]);
    const save = 'SELECT saml_idp_save(NULL::uuid,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)';
    expect(await tryDoor(del.id, save, IDP)).toMatch(/Only a System Admin changes the SAML configuration/);
  });

  it('the public provider list carries no entity id', async () => {
    const r = await db.query(`SELECT saml_idps_public_json() AS j`);
    for (const it of (r.rows[0].j.items as Record<string, unknown>[])) expect(Object.keys(it).sort()).toEqual(['id', 'label']);
  });
});

describe('XML entity check', () => {
  it('refuses an unknown entity even after a valid one in the same text', () => {
    expect(() => parseXml('<a>x &amp; y</a>')).not.toThrow();
    expect(() => parseXml('<a>x &amp; y &foo; z</a>')).toThrow();
    expect(() => parseXml('<a b="&lt; &bar;"/>')).toThrow();
  });
});
