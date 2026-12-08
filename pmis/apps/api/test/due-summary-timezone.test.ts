import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** Migration 4270 (audit P-L32): the due-summary time zone must be a name from pg_timezone_names, on save and in the hourly job. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('due summary time zone', () => {
  it('saves a real zone, refuses free text and a wrong-case name with 422, and still accepts null', async () => {
    const { api } = await actor(app, db, {});
    const ok = await api.call('put', '/me/due-summary', { timezone: 'Europe/Berlin' }, { 'If-Match': '*' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ timezone: 'Europe/Berlin' });
    for (const bad of ['Mars/Olympus', 'europe/berlin', "x'; select 1; --", '+99:99 bogus']) {
      expect((await api.call('put', '/me/due-summary', { timezone: bad }, { 'If-Match': '*' })).status).toBe(422);
    }
    expect((await api.call('put', '/me/due-summary', { timezone: null }, { 'If-Match': '*' })).status).toBe(200);
  });

  it('a zone stored earlier that is not valid no longer stops the hourly job', async () => {
    const { user } = await actor(app, db, {});
    await db.query(`INSERT INTO due_summary_settings (user_id, enabled, timezone) VALUES ($1, true, 'Not/AZone') ON CONFLICT (user_id) DO UPDATE SET enabled = true, timezone = 'Not/AZone'`, [user.id]);
    await expect(db.query('SELECT due_summary_due()')).resolves.toBeTruthy();
  });
});
