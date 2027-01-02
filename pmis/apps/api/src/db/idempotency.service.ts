import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DbService } from './db.service';
import { limit } from '../common/ops-limits';
import { ProblemException, problems } from '../common/problem';

/** A request that never finished (the API stopped in the middle of it) frees its key after this long. */
const PENDING_STALE_MS = 10 * 60 * 1000;
/** How long a replay waits for the first request of the same key to finish before it answers 409. */
const WAIT_MS = 120_000;
const POLL_MS = 150;
const KEY_PATTERN = /^[\x21-\x7e]{8,128}$/;

interface State {
  state: 'inserted' | 'pending' | 'done' | 'missing';
  same_body?: boolean;
  result?: { v?: unknown } | null;
}

/** How long a key is kept (Settings > Security > Limits, idempotency.retention_hours, default 24). */
const ttlMs = (): number => limit('idempotency.retention_hours') * 60 * 60 * 1000;

/**
 * Idempotency-Key (contract conventions): a replay of the same request within the retention time (24 hours by default) returns the first response.
 *
 * The entries are kept in PostgreSQL (table idempotency_keys, migrations 1405 and 1406), so a restart or a second API instance does not forget them.
 * The table has row security and no right for the application role: it is reached only through the definer functions idem_begin, idem_get, idem_finish,
 * idem_release and idem_sweep. A key is scoped to the signed-in user and the operation, and is bound to the request body: the same key with another body
 * is 422. A failed request is not remembered, so the client can retry it. A replay that arrives while the first request is still running waits for it and
 * returns its answer. The first request inserts its row (state pending) before it runs; only one request can insert a given key. The result is stored as
 * JSON. The calls use the plain client, outside the request transaction.
 */
@Injectable()
export class IdempotencyService {
  private readonly log = new Logger('Idempotency');
  private lastSweep = 0;

  constructor(private readonly db: DbService) {}

  async run<T>(userId: string, operation: string, key: string | undefined, body: unknown, fn: () => Promise<T>): Promise<T> {
    if (key === undefined) {
      // ARCH46-34: idempotency is mandatory on mutating operations, not opt-in. The mode is a
      // Settings > Security > Limits choice (idempotency.required_mode): 2 refuse (default),
      // 1 run once and warn, 0 off. The web client always sends a key; a refusal names the fix.
      const mode = limit('idempotency.required_mode');
      if (mode >= 2) {
        throw problems.validation([{ path: 'Idempotency-Key', code: 'required', message: 'This operation needs an Idempotency-Key header so a retry cannot apply it twice. Send a stable key (8 to 128 printable characters) and reuse it on retry.' }]);
      }
      if (mode === 1) this.log.warn(`mutating operation ${operation} ran without an Idempotency-Key (idempotency.required_mode=1)`);
      return fn();
    }
    if (!KEY_PATTERN.test(key)) {
      throw problems.validation([{ path: 'Idempotency-Key', code: 'invalid', message: 'Use 8 to 128 printable characters without spaces.' }]);
    }
    const id = `${userId}|${operation}|${key}`;
    const hash = createHash('sha256').update(JSON.stringify(body ?? null)).digest('hex');
    const deadline = Date.now() + WAIT_MS;
    await this.sweep(Date.now());
    let first = true;
    for (;;) {
      const seen = first ? await this.begin(id, hash) : await this.get(id, hash);
      first = false;
      if (seen.state === 'inserted') return this.runFirst(id, fn);
      if (seen.state === 'missing') {
        first = true; // the first request failed and removed its row: this one becomes the first
        continue;
      }
      if (!seen.same_body) {
        throw problems.validation([{ path: 'Idempotency-Key', code: 'key_reused', message: 'This key was used for a different request body.' }]);
      }
      if (seen.state === 'done') return seen.result?.v as T;
      if (Date.now() >= deadline) throw new ProblemException(409, 'conflict', { detail: 'The first request with this Idempotency-Key is still running. Try again shortly.' });
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }

  private async begin(id: string, hash: string): Promise<State> {
    const rows = await this.db.client.$queryRaw<{ r: State }[]>`SELECT idem_begin(${id}, ${hash}, ${Date.now()}::bigint, ${ttlMs()}::bigint, ${PENDING_STALE_MS}::bigint) AS r`;
    return rows[0]!.r;
  }

  private async get(id: string, hash: string): Promise<State> {
    const rows = await this.db.client.$queryRaw<{ r: State }[]>`SELECT idem_get(${id}, ${hash}) AS r`;
    return rows[0]!.r;
  }

  private async runFirst<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const client = this.db.client;
    let result: T;
    try {
      result = await fn();
    } catch (e) {
      await client.$executeRaw`SELECT idem_release(${id})`;
      throw e;
    }
    try {
      const json = JSON.stringify({ v: result });
      await client.$executeRaw`SELECT idem_finish(${id}, ${json}::jsonb)`;
    } catch (e) {
      // ARCH46-35: never swallow this silently. The caller still gets the result (the operation
      // already applied), but the failure is logged as an error and the key is released, so a
      // replay is visible as a fresh run instead of a remembered answer that was never stored.
      this.log.error(`idempotency result for ${id.split('|')[1] ?? 'operation'} could not be stored: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
      await client.$executeRaw`SELECT idem_release(${id})`;
    }
    return result;
  }

  /** Once a minute at most: drops expired rows and keeps only the newest `idempotency.max_entries` finished rows (Settings > Security > Limits). */
  private async sweep(now: number): Promise<void> {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    await this.db.client.$queryRaw`SELECT idem_sweep(${now}::bigint, ${ttlMs()}::bigint, ${PENDING_STALE_MS}::bigint, ${limit('idempotency.max_entries')}::int)`;
  }
}
