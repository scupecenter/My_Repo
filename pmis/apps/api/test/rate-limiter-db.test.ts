import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter, systemClock } from '../src/auth/rate-limiter';
import { DbService } from '../src/db/db.service';
import { startApp, superDb } from './helpers';

/** The rate limiter keeps its windows in PostgreSQL (migrations 1380 and 1460): a restart or a second process sees the same state. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter, systemClock } from '../src/auth/rate-limiter';
import { DbService } from '../src/db/db.service';
import type { Client as PgClient } from 'pg';
import { startApp, superDb } from './helpers';

/** The rate limiter keeps its windows in PostgreSQL (migration 1380): a restart or a second process sees the same state. */
let app: NestExpressApplication;
let l: RateLimiter;
let sdb: PgClient;
let now = 1_000_000;
beforeAll(async () => {
  app = await startApp();
  l = app.get(RateLimiter);
  sdb = await superDb();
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
    const rows = await sdb.query(`SELECT count(*)::int AS n FROM rate_limit_events WHERE key = $1`, ['k']);
    expect(rows.rows[0].n).toBe(3);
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

  it('is reachable only through the five doors: row security forced, no table right for the application role, EXECUTE only on the doors', async () => {
    const t = await sdb.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'rate_limit_events'`);
    expect(t.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const app_ = await sdb.query(`SELECT rolname FROM pg_roles WHERE rolname = 'pmis_app'`);
    if (app_.rows.length === 1) {
      const priv = await sdb.query(`SELECT has_table_privilege('pmis_app', 'rate_limit_events', 'SELECT') AS s, has_table_privilege('pmis_app', 'rate_limit_events', 'INSERT') AS i,
        has_table_privilege('pmis_app', 'rate_limit_events', 'DELETE') AS d`);
      expect(priv.rows[0]).toEqual({ s: false, i: false, d: false });
      for (const f of ['rl_hit(text,integer,bigint,bigint)', 'rl_fail_wait(text,bigint,bigint)', 'rl_fail(text,bigint,bigint)', 'rl_sweep(bigint,bigint)', 'rl_reset()']) {
  it('is reachable only through the five doors: row security forced, no table right for the application role, EXECUTE on the doors', async () => {
    const t = await sdb.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'rate_limit_events'`);
    expect(t.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const has = await sdb.query(`SELECT rolname FROM pg_roles WHERE rolname = 'pmis_app'`);
    if (has.rows.length === 1) {
      const priv = await sdb.query(`SELECT has_table_privilege('pmis_app', 'rate_limit_events', 'SELECT') AS s, has_table_privilege('pmis_app', 'rate_limit_events', 'INSERT') AS i,
        has_table_privilege('pmis_app', 'rate_limit_events', 'DELETE') AS d`);
      expect(priv.rows[0]).toEqual({ s: false, i: false, d: false });
      for (const f of ['rl_hit(text,bigint,bigint,integer)', 'rl_fail_state(text,bigint,bigint)', 'rl_fail_add(text,bigint,bigint)', 'rl_reset()', 'rl_sweep(bigint)']) {
        expect((await sdb.query(`SELECT has_function_privilege('pmis_app', $1, 'EXECUTE') AS x`, [f])).rows[0].x).toBe(true);
      }
    }
  });
});
