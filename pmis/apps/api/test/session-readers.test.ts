import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** 9469: ui_effective_brand and ui_effective_prefs check a signed context (a person, or the signed 'session' job the session lookup opens). */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('9469 session readers', () => {
  it('refuse a session with no person and no job (42501)', async () => {
    await db.query(`SELECT set_config('app.job_name', '', false)`);
    await expect(db.query(`SELECT ui_effective_brand(NULL)`)).rejects.toMatchObject({ code: '42501' });
    await expect(db.query(`SELECT ui_effective_prefs('{}'::jsonb)`)).rejects.toMatchObject({ code: '42501' });
  });
  it('answer under the session job', async () => {
    await db.query(`SELECT set_config('app.job_name', 'session', false)`);
    try {
      expect((await db.query(`SELECT ui_effective_brand(NULL) AS b`)).rows[0].b).toBeTruthy();
      expect((await db.query(`SELECT ui_effective_prefs('{}'::jsonb) AS p`)).rows[0].p).toBeTruthy();
    } finally {
      await db.query(`SELECT set_config('app.job_name', '', false)`);
    }
  });
});
