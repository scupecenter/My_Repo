import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** The verdict of rl_upload_hit (12247): one upload judged by its minute rate and its daily byte quota together. */
export interface UploadHitVerdict {
  allowed: boolean;
  reason: 'rate_limited' | 'upload_quota_exceeded' | null;
  retry_after: number;
  rate_remaining: number | null;
  quota_remaining_bytes: number | null;
}

/**
 * Sliding windows per key, kept in the PostgreSQL database (table rate_limit_events, migration 1380, reached only through the definer doors rl_hit, rl_upload_hit, rl_fail_state, rl_fail_add, rl_reset and rl_sweep), so a restart of the API does not forget them and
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
    const rows = await this.db.client.$queryRaw<{ w: number }[]>`SELECT rl_hit(${key}, ${now}::bigint, ${windowMs}::bigint, ${limit}::int) AS w`;
    return Number(rows[0]?.w ?? 0);
  }

  /**
   * Records one upload of `bytes` under `key` when both the sliding minute rate (`limit` uploads
   * inside `windowMs`) and the daily quota (`quotaBytes` since the UTC day start) allow it, in one
   * atomic door call (rl_upload_hit, 12247). A refused upload is not recorded. A limit or quota of
   * 0 disables that half. The state is the durable store, shared by every API process.
   */
  async uploadHit(key: string, bytes: number, limit: number, quotaBytes: number, windowMs = 60_000): Promise<UploadHitVerdict> {
    const now = this.clock.now();
    await this.sweep(now);
    const dayStart = Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`);
    const rows = await this.db.client.$queryRaw<{ j: UploadHitVerdict }[]>`
      SELECT rl_upload_hit(${key}, ${now}::bigint, ${windowMs}::bigint, ${limit}::int,
        ${Math.max(0, Math.floor(bytes))}::bigint, ${Math.max(0, Math.floor(quotaBytes))}::bigint, ${dayStart}::bigint) AS j`;
    const j = rows[0]?.j;
    if (!j) throw new Error('rl_upload_hit returned no verdict');
    return {
      allowed: j.allowed === true,
      reason: j.reason ?? null,
      retry_after: Number(j.retry_after ?? 0),
      rate_remaining: j.rate_remaining === null || j.rate_remaining === undefined ? null : Number(j.rate_remaining),
      quota_remaining_bytes: j.quota_remaining_bytes === null || j.quota_remaining_bytes === undefined ? null : Number(j.quota_remaining_bytes),
    };
  }

  /**
   * Progressive limiting (owner answer Q168): many people may sign in from one address behind NAT, so an address is never blocked for long. Only
   * failures count. The first `free` failures inside `windowMs` pass; after that every attempt waits `baseSec * 2^(n - free)` seconds after the last
   * failure, at most `maxSec`. Returns 0 when the attempt may go ahead, otherwise the seconds to wait. Does not record anything.
   * `own` is the number of reservations (progressiveBegin) the caller holds for this check, so the caller does not count against itself.
   */
  async progressiveWait(key: string, free: number, windowMs: number, baseSec: number, maxSec: number, own = 0): Promise<number> {
    const now = this.clock.now();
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
    const now = this.clock.now();
    await this.db.client.$executeRaw`SELECT rl_fail_add(${key}, ${now}::bigint, ${windowMs}::bigint)`;
  }

  async reset(): Promise<void> {
    await this.db.client.$executeRaw`SELECT rl_reset()`;
    this.inflight.clear();
  }

  /** Once a minute at most, drops every row older than a day: the longest window in use is an hour, so nothing live is lost. */
  private async sweep(now: number): Promise<void> {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    await this.db.client.$executeRaw`SELECT rl_sweep(${now}::bigint)`;
  }
}
