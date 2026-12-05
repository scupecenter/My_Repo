import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4141 (records review P1): as-built drawings file, revision, installer/tester/checker, acceptance-test values;
 * meetings venue, times, chair and distribution list. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('as-built and meetings P1 fields (4141)', () => {
  it('seeds the new as_built fields', async () => {
    const f = await db.query(
      `SELECT code, field_type FROM register_fields WHERE register_key = 'as_built' AND code IN
       ('drawings_file','revision_no','revision_date','installer','tester','checker','vswr','pim','throughput_mbps') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r.field_type]));
    expect(Object.keys(by).sort()).toEqual(['checker', 'drawings_file', 'installer', 'pim', 'revision_date', 'revision_no', 'tester', 'throughput_mbps', 'vswr']);
    expect(by.drawings_file).toBe('file');
    expect(by.installer).toBe('user');
    expect(by.vswr).toBe('number');
  });

  it('seeds the new meetings fields', async () => {
    const f = await db.query(
      `SELECT code, field_type FROM register_fields WHERE register_key = 'meetings' AND code IN
       ('venue','start_time','end_time','duration_minutes','chair','distribution_list') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r.field_type]));
    expect(Object.keys(by).sort()).toEqual(['chair', 'distribution_list', 'duration_minutes', 'end_time', 'start_time', 'venue']);
    expect(by.chair).toBe('user');
    expect(by.duration_minutes).toBe('number');
  });
});
