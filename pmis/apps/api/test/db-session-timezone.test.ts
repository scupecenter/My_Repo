import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../src/db/db.service';
import { startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** The API session runs in UTC even when the database (or server) default is a non-UTC zone such as Libya time. */
let app: NestExpressApplication;
let db: PgClient;
let dbName = '';

beforeAll(async () => {
  db = await superDb();
  dbName = (await db.query(`SELECT current_database() AS d`)).rows[0].d as string;
  // a server default of UTC+2, set before this file's app (and its pool) opens its connections
  await db.query(`ALTER DATABASE "${dbName}" SET timezone = 'Africa/Tripoli'`);
  app = await startApp();
});
afterAll(async () => {
  await db.query(`ALTER DATABASE "${dbName}" RESET timezone`);
  await app.close();
  await db.end();
});

describe('API session time zone', () => {
  it('is UTC although the database default is Africa/Tripoli', async () => {
    const rows = await app.get(DbService).client.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`;
    expect(rows[0]?.tz).toBe('UTC');
  });

  it('a new assignment is active now, so /me carries its grants', async () => {
    const a = await actor(app, db, { level: 'entry', grants: [['sites', 'view']], regions: [5], modules: null });
    const me = await a.api.call('get', '/me');
    expect(me.status).toBe(200);
    expect(me.body.assignments[0].is_active_now).toBe(true);
    expect((me.body.effective.nav as string[]).includes('sites')).toBe(true);
  });
});
