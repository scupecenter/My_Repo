import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter, systemClock } from '../src/auth/rate-limiter';
import { DbService } from '../src/db/db.service';
import { Client as PgClient } from 'pg';
import { startApp } from './helpers';

/**
 * The rate limiter keeps its windows in PostgreSQL (migration 1380): a restart or a second process sees the same state.
 * Runs on its own database (TEST_DATABASE_URL_RL): rl_reset is an unfiltered DELETE, so on the shared database the nine other suites that
 * reset the store inside their own tests wiped these windows mid-assertion (and this suite wiped theirs).
 */
let app: NestExpressApplication;
let l: RateLimiter;
let sdb: PgClient;
let now = 1_000_000;
beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_RL as string });
  l = app.get(RateLimiter);
  sdb = new PgClient({ connectionString: process.env.TEST_SUPER_URL_RL });
  await sdb.connect();
});
beforeEach(async () => {
  now = 1_000_000;
  l.setClock({ now: () => now });
  await l.reset();
});
afterAll(async () => {
  l.setClock(systemClock);
  await l.reset();
  await sdb.end();
  await app.close();
});

describe('rate limiter in the database', () => {
  it('allows N per window, reports the wait, and forgets after the window', async () => {
    for (let i = 0; i < 5; i++) expect(await l.hit('k', 5)).toBe(0);
    expect(await l.hit('k', 5)).toBeGreaterThan(0);
    expect(await l.hit('other', 5)).toBe(0);
    now += 30_000;
    expect(await l.hit('k', 5)).toBeGreaterThan(0);
    now += 31_000;
    expect(await l.hit('k', 5)).toBe(0);
  });

  it('does not record a refused attempt, so a client that keeps trying does not extend its block', async () => {
    for (let i = 0; i < 3; i++) expect(await l.hit('k', 3)).toBe(0);
    for (let i = 0; i < 5; i++) expect(await l.hit('k', 3)).toBeGreaterThan(0);
    const rows = (await sdb.query(`SELECT count(*)::int AS n FROM rate_limit_events WHERE key = 'k'`)).rows as { n: number }[];
    expect(rows[0]!.n).toBe(3);
  });

  it('survives a restart: a second limiter on the same database sees the first one\'s attempts', async () => {
    for (let i = 0; i < 4; i++) expect(await l.hit('restart', 4)).toBe(0);
    const again = new RateLimiter(app.get(DbService));
    again.setClock({ now: () => now });
    expect(await again.hit('restart', 4)).toBeGreaterThan(0);
  });

  it('lets exactly N of many parallel attempts through', async () => {
    const waits = await Promise.all(Array.from({ length: 20 }, () => l.hit('parallel', 5)));
    expect(waits.filter((w) => w === 0)).toHaveLength(5);
  });

  it('limits an address progressively: free failures, then a doubling wait capped at 60 s; successes do not count', async () => {
    const k = 'login:ip:198.51.100.7';
    for (let i = 0; i < 10; i++) {
      expect(await l.progressiveWait(k, 10, 900_000, 2, 60)).toBe(0);
      await l.progressiveFail(k, 900_000);
    }
    expect(await l.progressiveWait(k, 10, 900_000, 2, 60)).toBe(2);
    now += 2_000;
    expect(await l.progressiveWait(k, 10, 900_000, 2, 60)).toBe(0);
    await l.progressiveFail(k, 900_000);
    expect(await l.progressiveWait(k, 10, 900_000, 2, 60)).toBe(4);
    for (let i = 0; i < 10; i++) await l.progressiveFail(k, 900_000);
    expect(await l.progressiveWait(k, 10, 900_000, 2, 60)).toBe(60);
    now += 900_001; // the window passed: the address is free again
    expect(await l.progressiveWait(k, 10, 900_000, 2, 60)).toBe(0);
  });

  it('counts attempts still running as failures, so parallel attempts from one address cannot all pass the check', async () => {
    const k = 'login:ip:198.51.100.8';
    const releases: Array<() => void> = [];
    for (let i = 0; i < 10; i++) {
      releases.push(l.progressiveBegin(k)); // reserved before any await
      expect(await l.progressiveWait(k, 10, 900_000, 2, 60, 1)).toBe(0);
    }
    releases.push(l.progressiveBegin(k));
    expect(await l.progressiveWait(k, 10, 900_000, 2, 60, 1)).toBe(2);
    releases.forEach((r) => { r(); r(); }); // all ended; a second release is a no-op
    expect(await l.progressiveWait(k, 10, 900_000, 2, 60)).toBe(0);
  });


  it('uploadHit enforces the minute rate and the daily byte quota together, durably (12247)', async () => {
    const k = 'upload:documents:u1';
    // Rate: 2 per minute; quota: 1 MB per day.
    expect((await l.uploadHit(k, 600 * 1024, 2, 1024 * 1024)).allowed).toBe(true);
    const second = await l.uploadHit(k, 400 * 1024, 2, 1024 * 1024);
    expect(second).toMatchObject({ allowed: true, rate_remaining: 0, quota_remaining_bytes: 24 * 1024 });
    // The third upload inside the minute is refused by rate and records nothing.
    const refused = await l.uploadHit(k, 10, 2, 1024 * 1024);
    expect(refused).toMatchObject({ allowed: false, reason: 'rate_limited' });
    expect(refused.retry_after).toBeGreaterThan(0);
    // After the minute the rate frees, but the quota still refuses what does not fit.
    now += 61_000;
    const overQuota = await l.uploadHit(k, 600 * 1024, 2, 1024 * 1024);
    expect(overQuota).toMatchObject({ allowed: false, reason: 'upload_quota_exceeded', quota_remaining_bytes: 24 * 1024 });
    // The refused bytes were not spent: a file that fits the remainder still passes.
    expect((await l.uploadHit(k, 24 * 1024, 2, 1024 * 1024)).allowed).toBe(true);
    // Another surface and another person keep their own allowance.
    expect((await l.uploadHit('upload:qc-photos:u1', 600 * 1024, 2, 1024 * 1024)).allowed).toBe(true);
    expect((await l.uploadHit('upload:documents:u2', 600 * 1024, 2, 1024 * 1024)).allowed).toBe(true);
    // The next UTC day the quota is whole again.
    now = Date.parse('1970-01-02T00:00:01Z');
    expect((await l.uploadHit(k, 600 * 1024, 2, 1024 * 1024)).quota_remaining_bytes).toBe(424 * 1024);
  });

  it('uploadHit survives a restart and lets exactly the quota through in parallel (12247)', async () => {
    const k = 'upload:connect-attachments:u1';
    const verdicts = await Promise.all(Array.from({ length: 10 }, () => l.uploadHit(k, 200 * 1024, 100, 1024 * 1024)));
    expect(verdicts.filter((v) => v.allowed)).toHaveLength(5);
    const again = new RateLimiter(app.get(DbService));
    again.setClock({ now: () => now });
    expect((await again.uploadHit(k, 200 * 1024, 100, 1024 * 1024)).allowed).toBe(false);
  });

  it('is reachable only through the six doors: row security forced, no table right for the application role, EXECUTE on the doors', async () => {
    const t = await sdb.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'rate_limit_events'`);
    expect(t.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const has = await sdb.query(`SELECT rolname FROM pg_roles WHERE rolname = 'sham_app'`);
    if (has.rows.length === 1) {
      const priv = await sdb.query(`SELECT has_table_privilege('sham_app', 'rate_limit_events', 'SELECT') AS s, has_table_privilege('sham_app', 'rate_limit_events', 'INSERT') AS i,
        has_table_privilege('sham_app', 'rate_limit_events', 'DELETE') AS d`);
      expect(priv.rows[0]).toEqual({ s: false, i: false, d: false });
      for (const f of ['rl_hit(text,bigint,bigint,integer)', 'rl_upload_hit(text,bigint,bigint,integer,bigint,bigint,bigint)', 'rl_fail_state(text,bigint,bigint)', 'rl_fail_add(text,bigint,bigint)', 'rl_reset()', 'rl_sweep(bigint)']) {
        expect((await sdb.query(`SELECT has_function_privilege('sham_app', $1, 'EXECUTE') AS x`, [f])).rows[0].x).toBe(true);
      }
    }
  });
});
