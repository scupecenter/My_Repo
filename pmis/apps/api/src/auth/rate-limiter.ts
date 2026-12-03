import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** A day: the longest window in use is an hour, so nothing live is lost. */
const KEEP_MS = 24 * 60 * 60_000;

/**
 * Sliding windows per key, kept in the PostgreSQL database (table rate_limit_events, migrations 1380 and 1460), so a restart of the API does not forget
 * them and several API processes share them. The table has row security and no right for the application role: it is reached only through the definer
 * functions rl_hit, rl_fail_wait, rl_fail, rl_sweep and rl_reset, each a single statement outside the request transaction, so a failed or rolled-back
 * request still counts. One advisory lock per key (inside rl_hit and rl_fail) keeps the check and the insert atomic. Only the attempts that are in
 * flight right now are kept in this process: they end with the request that made them.
/**
 * Sliding windows per key, kept in the PostgreSQL database (table rate_limit_events, migration 1380, reached only through the definer doors rl_hit, rl_fail_state, rl_fail_add, rl_reset and rl_sweep), so a restart of the API does not forget them and
 * several API processes share them. The writes use the plain client, outside the request transaction, so a failed or rolled-back request still counts.
 * Each door takes one advisory lock per key, so the check and the insert are atomic. Only the attempts that are in flight right now are kept in this process: they end with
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
    const rows = await this.db.client.$queryRaw<{ n: number }[]>`SELECT rl_hit(${key}, ${limit}::integer, ${windowMs}::bigint, ${now}::bigint) AS n`;
    return rows[0]?.n ?? 0;
    const rows = await this.db.client.$queryRaw<{ w: number }[]>`SELECT rl_hit(${key}, ${now}::bigint, ${windowMs}::bigint, ${limit}::int) AS w`;
    return Number(rows[0]?.w ?? 0);
  }

  /**
   * Progressive limiting (owner answer Q168): many people may sign in from one address behind NAT, so an address is never blocked for long. Only
   * failures count. The first `free` failures inside `windowMs` pass; after that every attempt waits `baseSec * 2^(n - free)` seconds after the last
   * failure, at most `maxSec`. Returns 0 when the attempt may go ahead, otherwise the seconds to wait. Does not record anything.
   * `own` is the number of reservations (progressiveBegin) the caller holds for this check, so the caller does not count against itself.
   */
  async progressiveWait(key: string, free: number, windowMs: number, baseSec: number, maxSec: number, own = 0): Promise<number> {
    const now = this.clock.now();
    const rows = await this.db.client.$queryRaw<{ r: { n: number; last: number | null } }[]>`
      SELECT rl_fail_wait(${key}, ${windowMs}::bigint, ${now}::bigint) AS r`;
    const pending = Math.max(0, (this.inflight.get(key) ?? 0) - own);
    const n = (rows[0]?.r.n ?? 0) + pending;
    if (n < free) return 0;
    const last = pending > 0 ? now : (rows[0]?.r.last ?? now);
    const st = await this.db.client.$queryRaw<{ j: { n: number; last: number | null } }[]>`SELECT rl_fail_state(${key}, ${now}::bigint, ${windowMs}::bigint) AS j`;
    const rows = [st[0]?.j ?? { n: 0, last: null }];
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
    await this.db.client.$executeRaw`SELECT rl_fail(${key}, ${windowMs}::bigint, ${this.clock.now()}::bigint)`;
    const now = this.clock.now();
    await this.db.client.$executeRaw`SELECT rl_fail_add(${key}, ${now}::bigint, ${windowMs}::bigint)`;
  }

  async reset(): Promise<void> {
    await this.db.client.$executeRaw`SELECT rl_reset()`;
    this.inflight.clear();
  }

  /** Once a minute at most, drops every row older than a day. */
  private async sweep(now: number): Promise<void> {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    await this.db.client.$executeRaw`SELECT rl_sweep(${now}::bigint, ${KEEP_MS}::bigint)`;
  /** Once a minute at most, drops every row older than a day: the longest window in use is an hour, so nothing live is lost. */
  private async sweep(now: number): Promise<void> {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    await this.db.client.$executeRaw`SELECT rl_sweep(${now}::bigint)`;
  }
}
