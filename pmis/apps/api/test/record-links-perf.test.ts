import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp } from './helpers';
import { plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * LH-1 (R3-16): the record_links store at 100k rows, in a database of its own (TEST_DATABASE_URL_LINKPERF). The seed loads 1,000 register
 * records with 100 link fields each (100,000 record_links rows built by the sync trigger itself; record-links-seed.sql). The read path of one
 * record's links, through the API (row-level security on both ends) and through record_links_of directly, must stay under the CLAUDE.md page
 * budget of 2 seconds; the time is the median of five calls, as in dashboard-perf.
 * Runs with the perf step (npm run test:perf), not in the parallel suite, so the runner's load does not bend the timings.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

// Record 0 of the seed: 100 links out (its fields) and 100 links in (records 900 to 999 wrap onto it).
const HOT = '00000000-0000-4000-8000-000000000000';

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_LINKPERF as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_LINKPERF as string });
  await db.connect();
  await db.query(readFileSync(join(__dirname, 'record-links-seed.sql'), 'utf8'));
  admin = await plainAdmin(app, db, true);
}, 180_000);
afterAll(async () => {
  await db.end();
  await app.close();
});

/** The median time of `runs` calls (one slow run under load is not the page time). */
async function medianMs(fn: () => Promise<unknown>, runs = 5): Promise<number> {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

describe('record_links at 100k rows (LH-1)', () => {
  it('the seed holds exactly 100,000 links, so the benchmark cannot silently shrink', async () => {
    const r = await db.query(`SELECT count(*)::int AS n FROM record_links`);
    expect(r.rows[0].n).toBe(100000);
  });

  it('GET /record-links of a record stays under 2 seconds in the 100k store', async () => {
    let items = 0;
    const ms = await medianMs(async () => {
      const res = await admin.api.call('get', `/record-links?kind=register_record&id=${HOT}`);
      expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
      items = res.body.items.length;
    });
    expect(items).toBe(200);
    expect(ms).toBeLessThan(2000);
  });

  it('record_links_of stays under 2 seconds too', async () => {
    let count = 0;
    const ms = await medianMs(async () => {
      const r = await db.query(`SELECT record_links_of('register_record', $1::uuid) AS o`, [HOT]);
      count = (r.rows[0].o as unknown[]).length;
    });
    expect(count).toBe(200);
    expect(ms).toBeLessThan(2000);
  });
});
