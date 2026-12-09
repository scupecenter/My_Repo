import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/** 9336 (review batch 4): saml_link_user signs no System Admin account in, also when the subject already matches. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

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

describe('System Admin accounts and the SAML door', () => {
  it('saml_link_user refuses a System Admin whose subject already matches', async () => {
    const admin = await makeAdmin(db);
    const idp = (await db.query(
      `INSERT INTO saml_idps (entity_id, label, sso_url, certificate, created_by, allowed_domains, enabled)
       VALUES ($1, 'Hardening', 'https://idp.example.invalid/sso', E'-----BEGIN CERTIFICATE-----\\nxx\\n-----END CERTIFICATE-----', $2, '{example.test}', true) RETURNING id`,
      [`https://idp.example.invalid/${admin.id}`, admin.id])).rows[0].id as string;
    try {
      await db.query('UPDATE users SET saml_idp_id = $1, saml_subject = $2 WHERE id = $3', [idp, 'admin-subject', admin.id]);
      await db.query(`INSERT INTO saml_used_assertions (idp_id, assertion_id, expires_at, subject) VALUES ($1, $2, now() + interval '1 minute', $3)`, [idp, `a-${admin.id}`, 'admin-subject']);
      const msg = await run('saml_callback', () => db.query('SELECT saml_link_user($1::uuid,$2,$3,$4,false)', [idp, 'admin-subject', admin.email, 'A']));
      expect(msg).toMatch(/System Admin/);
    } finally {
      await db.query('UPDATE users SET saml_idp_id = NULL, saml_subject = NULL WHERE id = $1', [admin.id]);
      await db.query('DELETE FROM saml_used_assertions WHERE idp_id = $1', [idp]);
      await db.query('DELETE FROM saml_idps WHERE id = $1', [idp]);
    }
  });
});

