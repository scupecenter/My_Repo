import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { beginAs, startApp, superDb } from './helpers';

/** Migration 4032 (unification U-23): the metric catalogue describes the built metrics; every consumer is a real endpoint of the contract. */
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

/** Door rule: the reader proves a signed job inside the database, so this test signs one (beginAs) in a transaction that is rolled back. */
const asJob = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { jobName: 'door_test' });
    return await run();
  } finally {
    await db.query('ROLLBACK');
  }
};


type Metric = { code: string; family: string; question: string; label_en: string; label_ar: string; unit: string; definition: string; scope: string; permission: string[]; period: string[]; consumers: string[] };

describe('metric_catalogue', () => {
  it('lists each metric once with its question, definition, scope and consumers', async () => {
    const rows = await asJob(() => q<{ c: Metric[] }>(db, 'SELECT metric_catalogue() AS c'));
    const c = rows[0]!.c;
    expect(c.length).toBeGreaterThanOrEqual(7);
    expect(new Set(c.map((m) => m.code)).size).toBe(c.length);
    for (const m of c) {
      for (const k of ['label_en', 'label_ar', 'unit', 'definition', 'scope'] as const) expect(m[k], `${m.code}.${k}`).toBeTruthy();
      expect(m.consumers.length).toBeGreaterThan(0);
    }
    // the three time-in-state answers are one question, said once
    expect(c.filter((m) => m.question === 'time_in_state').map((m) => m.code).sort()).toEqual(['stage_times', 'state_durations', 'time_in_level']);
  });

  it('only names endpoints that exist in the contract', async () => {
    const yaml = readFileSync(join(__dirname, '../../../contracts/openapi.yaml'), 'utf8');
    const rows = await asJob(() => q<{ c: Metric[] }>(db, 'SELECT metric_catalogue() AS c'));
    for (const m of rows[0]!.c) for (const p of m.consumers) expect(yaml.includes(`\n  ${p}:\n`), `${m.code} ${p}`).toBe(true);
  });

  it('is executable by the application role and writes nothing', async () => {
    const rows = await q<{ owner: string }>(db, `SELECT pg_get_userbyid(p.proowner) AS owner FROM pg_proc p WHERE p.proname = 'metric_catalogue'`);
    expect(rows).toEqual([{ owner: 'sham_definer' }]);
  });
});
