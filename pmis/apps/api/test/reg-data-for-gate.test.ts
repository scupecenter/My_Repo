import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/** 9517 (security review G4): reg_data_for reads only behind a signed-in person, a signed job or a migration; a bare session is refused. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await app.close();
  await db.end();
});

describe('reg_data_for door (9517)', () => {
  const call = `SELECT reg_data_for(NULL, 'no_such_register', 'x', NULL, '{"a": 1}'::jsonb) AS r`;
  it('refuses a session with no actor and no job context', async () => {
    await db.query(`SELECT set_config('app.user_id', '', false)`);
    await expect(db.query(call)).rejects.toMatchObject({ code: '42501', message: expect.stringContaining('reg_data_for') });
  });
  it('answers a signed-in person and the result is unchanged', async () => {
    await db.query(`SELECT set_config('app.user_id', $1, false)`, [admin.user.id]);
    const r = await db.query(call);
    expect(r.rows[0].r).toEqual({ a: 1 });
    await db.query(`SELECT set_config('app.user_id', '', false)`);
  });
  it('answers the signed job context', async () => {
    await db.query(`SELECT set_config('app.via', 'job', false)`);
    await db.query(`SELECT set_config('app.job_name', 'registers_tick', false)`);
    const r = await db.query(call);
    expect(r.rows[0].r).toEqual({ a: 1 });
    await db.query(`SELECT set_config('app.via', '', false)`);
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  });
});
