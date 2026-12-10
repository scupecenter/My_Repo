import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/** 9773 (P-M14): revealing a lock-code ciphertext needs the edit grant and the step-up in the database, not only the view grant. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('site_access_lock_code_get', () => {
  it('asks for the edit grant and the step-up', async () => {
    const r = await db.query(`SELECT prosrc FROM pg_proc WHERE proname = 'site_access_lock_code_get'`);
    expect(r.rows[0].prosrc).toContain("site_access_lock_code_record(p_record, 'edit')");
    expect(r.rows[0].prosrc).toContain('app_ctx_stepup()');
    expect(r.rows[0].prosrc).not.toContain("site_access_lock_code_record(p_record, 'view')");
  });
  it('is still closed while the setting is off, with or without a step-up', async () => {
    const admin = (await makeAdmin(db)).id;
    for (const over of [{}, { stepupUntil: new Date(Date.now() + 300_000) }]) {
      await db.query('BEGIN');
      await beginAs(db, admin, over);
      await expect(db.query(`SELECT site_access_lock_code_get(gen_random_uuid(), 'door test reason')`)).rejects.toThrow();
      await db.query('ROLLBACK');
    }
  });
});
