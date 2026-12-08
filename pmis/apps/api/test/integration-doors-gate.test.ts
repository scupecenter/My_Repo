import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** 9417 (audit batch 5): esign_mark_sent, sync_event_mark and saml_assertion_seen check their caller. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const NIL = '00000000-0000-0000-0000-000000000000';
const run = async (who: 'anon' | 'user' | 'admin' | { job: string }, sql: string, args: unknown[]): Promise<string> => {
  await db.query('BEGIN');
  try {
    if (typeof who === 'object') await beginAs(db, null, { via: 'job', jobName: who.job });
    else if (who === 'anon') await beginAs(db, null);
    else await beginAs(db, (who === 'admin' ? await makeAdmin(db) : await makeUser(db)).id);
    await db.query(sql, args);
    return 'ok';
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.query('ROLLBACK');
  }
};

describe('integration doors check their caller', () => {
  it('esign_mark_sent refuses an anonymous or non-admin caller before it looks at the envelope', async () => {
    for (const who of ['anon', 'user'] as const) {
      const msg = await run(who, 'SELECT esign_mark_sent($1::uuid, $2, $3)', [NIL, 'x', null]);
      expect(msg, who).not.toBe('ok');
      expect(msg, who).not.toMatch(/not_found/);
    }
  });

  it('sync_event_mark refuses an anonymous or non-admin caller before it looks at the event', async () => {
    for (const who of ['anon', 'user'] as const) {
      const msg = await run(who, 'SELECT sync_event_mark($1::uuid, $2, $3)', [NIL, 'sent', 'x']);
      expect(msg, who).not.toBe('ok');
      expect(msg, who).not.toMatch(/not_found/);
    }
  });

  it('saml_assertion_seen opens only inside the saml_callback job context', async () => {
    const admin = await makeAdmin(db);
    const idp = (await db.query(
      `INSERT INTO saml_idps (entity_id, label, sso_url, certificate, created_by, allowed_domains, enabled)
       VALUES ($1, 'Gate', 'https://idp.example.invalid/sso', E'-----BEGIN CERTIFICATE-----\\nxx\\n-----END CERTIFICATE-----', $2, '{example.test}', true) RETURNING id`,
      [`https://idp.example.invalid/gate-${admin.id}`, admin.id])).rows[0].id as string;
    try {
      const args = [idp, `gate-${admin.id}`, new Date(Date.now() + 60_000).toISOString()];
      const q = 'SELECT saml_assertion_seen($1::uuid, $2, $3::timestamptz)';
      expect(await run('anon', q, args)).toMatch(/saml callback context required/);
      expect(await run({ job: 'oidc_callback' }, q, args)).toMatch(/saml callback context required/);
      expect(await run({ job: 'saml_callback' }, q, args)).toBe('ok');
    } finally {
      await db.query('DELETE FROM saml_used_assertions WHERE idp_id = $1', [idp]);
      await db.query('DELETE FROM saml_idps WHERE id = $1', [idp]);
    }
  });
});
