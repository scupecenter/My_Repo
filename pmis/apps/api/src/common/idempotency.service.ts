import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DbService } from '../db/db.service';
import { limit } from '../ops/ops-limits';
import { ProblemException, problems } from './problem';

const TTL_MS = 24 * 60 * 60 * 1000;
/** A request that never finished (the API stopped in the middle of it) frees its key after this long. */
const PENDING_STALE_MS = 10 * 60 * 1000;
/** How long a replay waits for the first request of the same key to finish before it answers 409. */
const WAIT_MS = 120_000;
const POLL_MS = 150;
const KEY_PATTERN = /^[\x21-\x7e]{8,128}$/;

interface Row {
  body_hash: string;
  state: string;
  result: { v?: unknown } | null;
}

/**
 * Idempotency-Key (contract conventions): a replay of the same request within 24 hours returns the first response.
 *
 * The entries are kept in PostgreSQL (table idempotency_keys, migration 1405), so a restart or a second API instance does not forget them. A key is
 * scoped to the signed-in user and the operation, and is bound to the request body: the same key with another body is 422. A failed request is not
 * remembered, so the client can retry it. A replay that arrives while the first request is still running waits for it and returns its answer.
 * The first request inserts its row (state pending) before it runs; only one request can insert a given key. The result is stored as JSON.
 * The writes use the plain client, outside the request transaction.
 */
@Injectable()
export class IdempotencyService {
  private lastSweep = 0;

  constructor(private readonly db: DbService) {}

  async run<T>(userId: string, operation: string, key: string | undefined, body: unknown, fn: () => Promise<T>): Promise<T> {
    if (key === undefined) return fn();
    if (!KEY_PATTERN.test(key)) {
      throw problems.validation([{ path: 'Idempotency-Key', code: 'invalid', message: 'Use 8 to 128 printable characters without spaces.' }]);
    }
    const id = `${userId}|${operation}|${key}`;
    const hash = createHash('sha256').update(JSON.stringify(body ?? null)).digest('hex');
    const client = this.db.client;
    const deadline = Date.now() + WAIT_MS;
    await this.sweep(Date.now());
    for (;;) {
      const now = Date.now();
      await client.$executeRaw`DELETE FROM idempotency_keys WHERE id = ${id} AND (at_ms <= ${now - TTL_MS} OR (state = 'pending' AND at_ms <= ${now - PENDING_STALE_MS}))`;
      const inserted = await client.$executeRaw`INSERT INTO idempotency_keys (id, body_hash, at_ms, state) VALUES (${id}, ${hash}, ${now}, 'pending') ON CONFLICT (id) DO NOTHING`;
      if (inserted === 1) return this.runFirst(id, fn);
      const rows = await client.$queryRaw<Row[]>`SELECT body_hash, state, result FROM idempotency_keys WHERE id = ${id}`;
      const seen = rows[0];
      if (!seen) continue; // the first request failed and removed its row: this one becomes the first
      if (seen.body_hash !== hash) {
        throw problems.validation([{ path: 'Idempotency-Key', code: 'key_reused', message: 'This key was used for a different request body.' }]);
      }
      if (seen.state === 'done') return seen.result?.v as T;
      if (Date.now() >= deadline) throw new ProblemException(409, 'conflict', { detail: 'The first request with this Idempotency-Key is still running. Try again shortly.' });
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }

  private async runFirst<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const client = this.db.client;
    let result: T;
    try {
      result = await fn();
    } catch (e) {
      await client.$executeRaw`DELETE FROM idempotency_keys WHERE id = ${id}`;
      throw e;
    }
    try {
      const json = JSON.stringify({ v: result });
      await client.$executeRaw`UPDATE idempotency_keys SET state = 'done', result = ${json}::jsonb WHERE id = ${id}`;
    } catch {
      // A result that cannot be stored is not remembered: the caller still gets it, and a replay runs again.
      await client.$executeRaw`DELETE FROM idempotency_keys WHERE id = ${id}`;
    }
    return result;
  }

  /** Once a minute at most: drops expired rows and keeps only the newest `idempotency.max_entries` (Settings > Security > Limits). */
  private async sweep(now: number): Promise<void> {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    const max = limit('idempotency.max_entries');
    await this.db.client.$executeRaw`DELETE FROM idempotency_keys WHERE at_ms <= ${now - TTL_MS} OR (state = 'pending' AND at_ms <= ${now - PENDING_STALE_MS})`;
    await this.db.client.$executeRaw`DELETE FROM idempotency_keys WHERE id IN (SELECT id FROM idempotency_keys WHERE state = 'done' ORDER BY at_ms DESC OFFSET ${max})`;
  }
}
