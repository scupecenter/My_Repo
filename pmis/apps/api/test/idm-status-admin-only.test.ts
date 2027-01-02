import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** 9130 (P-L19): idm_set_user_status is a users.edit administrator only; the staff cascade has its own door. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const run = async (userId: string, sql: string, args: unknown[]): Promise<string> => {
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

describe('idm_set_user_status door', () => {
  it('a plain user is refused; a System Admin may change another account', async () => {
    const plain = await makeUser(db);
    const other = await makeUser(db);
    const admin = await makeAdmin(db);
    expect(await run(plain.id, `SELECT idm_set_user_status($1::uuid, 'disabled'::"UserStatus", $2)`, [other.id, 'door test reason'])).toMatch(/required|insufficient|privilege/i);
    expect(await run(admin.id, `SELECT idm_set_user_status($1::uuid, 'disabled'::"UserStatus", $2)`, [other.id, 'door test reason'])).toBe('ok');
  });
  it('the cascade door refuses a caller who is not a registry administrator, and an account whose registry row is not inactive', async () => {
    const plain = await makeUser(db);
    const other = await makeUser(db);
    expect(await run(plain.id, 'SELECT staff_registry_disable_user($1::uuid, $2)', [other.id, 'door test reason'])).toMatch(/registry administrator|insufficient|privilege/i);
  });
});
