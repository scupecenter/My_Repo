import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/**
 * Sliding windows per key, kept in the PostgreSQL database (table rate_limit_events, migration 1351), so a restart of the API does not forget them and
 * several API processes share them. The writes use the plain client, outside the request transaction, so a failed or rolled-back request still counts.
 * One advisory lock per key keeps the check and the insert atomic. Only the attempts that are in flight right now are kept in this process: they end with
 * the request that made them.
 */
@Injectable()
export class RateLimiter {
  /** Attempts that passed progressiveWait and have not finished yet: they count as failures until they end, so parallel attempts cannot all pass. */
  private readonly inflight = new Map<string, number>();
  private clock: Clock = systemClock;
  private lastSweep = 0;

  constructor(private readonly db: DbService) {}

  setClock(clock: Clock): void {
    this.clock = clock;
  }

  /**
   * Records an attempt and says whether it is allowed. Returns 0 when allowed, otherwise the seconds to wait.
   * Rejected attempts are not recorded, so a client that keeps trying does not extend its own block.
   */
  async hit(key: string, limit: number, windowMs = 60_000): Promise<number> {
    const now = this.clock.now();
    await this.sweep(now);
    return this.db.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'rate:' + key}, 0))`;
      await tx.$executeRaw`DELETE FROM rate_limit_events WHERE key = ${key} AND kind = 'hit' AND at_ms <= ${now - windowMs}`;
      const rows = await tx.$queryRaw<{ n: number; oldest: number | null }[]>`
        SELECT count(*)::int AS n, min(at_ms)::float8 AS oldest FROM rate_limit_events WHERE key = ${key} AND kind = 'hit'`;
      const n = rows[0]?.n ?? 0;
      if (n >= limit) {
        const oldest = rows[0]?.oldest ?? now;
        return Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      }
      await tx.$executeRaw`INSERT INTO rate_limit_events (key, kind, at_ms) VALUES (${key}, 'hit', ${now})`;
      return 0;
    });
  }

  /**
   * Progressive limiting (owner answer Q168): many people may sign in from one address behind NAT, so an address is never blocked for long. Only
   * failures count. The first `free` failures inside `windowMs` pass; after that every attempt waits `baseSec * 2^(n - free)` seconds after the last
   * failure, at most `maxSec`. Returns 0 when the attempt may go ahead, otherwise the seconds to wait. Does not record anything.
   * `own` is the number of reservations (progressiveBegin) the caller holds for this check, so the caller does not count against itself.
   */
  async progressiveWait(key: string, free: number, windowMs: number, baseSec: number, maxSec: number, own = 0): Promise<number> {
    const now = this.clock.now();
    const rows = await this.db.client.$queryRaw<{ n: number; last: number | null }[]>`
      SELECT count(*)::int AS n, max(at_ms)::float8 AS last FROM rate_limit_events WHERE key = ${key} AND kind = 'fail' AND at_ms > ${now - windowMs}`;
    const pending = Math.max(0, (this.inflight.get(key) ?? 0) - own);
    const n = (rows[0]?.n ?? 0) + pending;
    if (n < free) return 0;
    const last = pending > 0 ? now : (rows[0]?.last ?? now);
    const wait = Math.min(maxSec, baseSec * 2 ** Math.min(30, n - free)) * 1000;
    const left = last + wait - now;
    return left > 0 ? Math.max(1, Math.ceil(left / 1000)) : 0;
  }

  /**
   * Reserves a slot for an attempt, synchronously, before any await: until the returned release runs, the attempt counts as a failure for the
   * others. Call progressiveWait with own = 1 after it, and release once the attempt ends (after progressiveFail when it failed). Release is idempotent.
   */
  progressiveBegin(key: string): () => void {
    this.inflight.set(key, (this.inflight.get(key) ?? 0) + 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const left = (this.inflight.get(key) ?? 1) - 1;
      if (left > 0) this.inflight.set(key, left);
      else this.inflight.delete(key);
    };
  }

  /** Records a failure for progressiveWait. At most the last 1000 failures of a key are kept. */
  async progressiveFail(key: string, windowMs: number): Promise<void> {
    const now = this.clock.now();
    await this.db.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'rate:' + key}, 0))`;
      await tx.$executeRaw`DELETE FROM rate_limit_events WHERE key = ${key} AND kind = 'fail' AND (at_ms <= ${now - windowMs} OR at_ms NOT IN (
        SELECT at_ms FROM rate_limit_events WHERE key = ${key} AND kind = 'fail' ORDER BY at_ms DESC LIMIT 999))`;
      await tx.$executeRaw`INSERT INTO rate_limit_events (key, kind, at_ms) VALUES (${key}, 'fail', ${now})`;
    });
  }

  async reset(): Promise<void> {
    await this.db.client.$executeRaw`DELETE FROM rate_limit_events`;
    this.inflight.clear();
  }

  /** Once a minute at most, drops every row older than a day: the longest window in use is an hour, so nothing live is lost. */
  private async sweep(now: number): Promise<void> {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    await this.db.client.$executeRaw`DELETE FROM rate_limit_events WHERE at_ms <= ${now - 24 * 60 * 60_000}`;
  }
}
