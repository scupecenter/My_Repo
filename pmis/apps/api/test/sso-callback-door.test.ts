import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';

/** 9336 (P-L2): the SSO callback doors need the signed callback job context and a fresh flow proof. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const HASH = 'a'.repeat(64);
const NIL = '00000000-0000-0000-0000-000000000000';

const run = async (job: string | null, sql: string, args: unknown[]): Promise<string> => {
  await db.query('BEGIN');
  try {
    if (job) await beginAs(db, null, { via: 'job', jobName: job });
    await db.query(sql, args);
    return 'ok';
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.query('ROLLBACK');
  }
};

const FINISH = 'SELECT oidc_state_finish($1,$2,$3)';
const UPSERT = 'SELECT * FROM oidc_user_upsert($1,$2,$3,$4)';
const LINK = 'SELECT saml_link_user($1::uuid,$2,$3,$4,$5)';

describe('SSO callback doors', () => {
  it('every door refuses a call outside the signed callback context', async () => {
    expect(await run(null, FINISH, [HASH, 'a@corp.example', false])).toMatch(/oidc callback context required/);
    expect(await run(null, UPSERT, ['a@corp.example', 'A', 's1', true])).toMatch(/oidc callback context required/);
    expect(await run(null, LINK, [NIL, 's1', 'a@corp.example', 'A', true])).toMatch(/saml callback context required/);
  });

  it('the other protocol\'s job name does not open a door', async () => {
    expect(await run('saml_callback', UPSERT, ['a@corp.example', 'A', 's1', true])).toMatch(/oidc callback context required/);
    expect(await run('oidc_callback', LINK, [NIL, 's1', 'a@corp.example', 'A', true])).toMatch(/saml callback context required/);
  });

  it('with the right context but no fresh flow proof, the upsert and the link are refused', async () => {
    expect(await run('oidc_callback', UPSERT, ['nobody@corp.example', 'A', 's1', true])).toMatch(/no fresh sign-in attempt/);
    expect(await run('saml_callback', LINK, [NIL, 's1', 'a@corp.example', 'A', true])).toMatch(/no fresh accepted assertion/);
  });

  it('the state door with the right context runs (an unknown state binds nothing)', async () => {
    expect(await run('oidc_callback', FINISH, [HASH, 'a@corp.example', false])).toBe('ok');
  });
});
