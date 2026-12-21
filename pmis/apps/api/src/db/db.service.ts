import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { APP_CONFIG, AppConfig } from '../config/config';
import { applyContext, type RequestContext } from '../common/context';
import { parseContextKey, setContextKey } from '../common/session-context';
import { instrumentTx } from '../common/api-perf';

import type { Tx } from './tx';

export type { Tx } from './tx';

interface TxStore {
  /** Absent in deferred mode (an @ExternalCall handler): no transaction is open while the external service answers. */
  tx?: Tx;
  deferred?: boolean;
  /** The context the transaction began with (migration 0069), so a side transaction of the same request can begin the same one. */
  ctx?: RequestContext;
}
const als = new AsyncLocalStorage<TxStore>();

/**
 * The only door to the database. Inside a request, `tx` is the request transaction that already carries
 * the verified session context (app_begin, migration 0069). Outside one it is the plain client.
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  readonly client: PrismaClient;
  private readonly pool: Pool;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const key = parseContextKey(config.contextKey);
    if (!key) throw new Error('SHAM_CONTEXT_KEY is missing or not 64 hex characters');
    setContextKey(key);
    // Prisma 7: the connection goes through a driver adapter, and the pool
    // size is the pg Pool `max` alone (a `connection_limit` URL parameter is
    // a Prisma 6 engine setting; pg ignores it, so none is appended). The 5 s
    // connect timeout matches the Prisma 6 engine default (pg defaults to 0,
    // no timeout). `$on` and the `log` event emission still exist in Prisma 7
    // (the generated client declares them); this service registers no handler
    // because errors are thrown to the caller and the problem filter turns
    // them into answers, and nothing extra is written to stderr.
    this.pool = new Pool({
      connectionString: config.databaseUrl,
      max: config.dbPoolSize,
      connectionTimeoutMillis: 5_000,
      // Every session runs in UTC whatever the server or database default is. The pg driver adapter reads a timestamptz as UTC wall time, so on a
      // server set to Libya time (UTC+2) every "now" read back was two hours late (a new assignment looked not yet valid and /me returned no grants).
      // A startup parameter, so it holds from the first statement of each connection.
      options: '-c timezone=UTC',
    });
    const adapter = new PrismaPg(this.pool);
    this.client = new PrismaClient({ adapter });
  }

  get tx(): Tx {
    const store = als.getStore();
    if (store?.tx) {
      // 11987: inside a measured request the transaction client is instrumented
      // (query count, database time, N+1 shapes); outside one it is untouched.
      return instrumentTx(store.tx);
    }
    if (store?.deferred && store.ctx) return this.statementTx(store.ctx);
    return instrumentTx(this.client);
  }

  /**
   * Deferred mode for an @ExternalCall handler: the signed request context is
   * ambient but NO transaction is open, so an external call (AI provider,
   * Google Maps, mailbox, integration) never holds a pooled connection while
   * it answers. Every database statement the handler runs through `tx` opens
   * its own short transaction that begins with the same signed context
   * (app_begin, migration 0069) and commits on its own; statements therefore
   * keep the caller's regions, grants and audit context exactly as in the
   * request transaction, at the price of all-or-nothing atomicity across
   * statements, which these handlers do not rely on (each door statement is
   * already its own unit, and the external answer is recorded after it).
   */
  runDeferred<T>(ctx: RequestContext, fn: () => Promise<T>): Promise<T> {
    return als.run({ ctx, deferred: true }, fn);
  }

  /** True while an @ExternalCall handler runs with no open transaction. */
  get inDeferred(): boolean {
    const store = als.getStore();
    return store?.deferred === true && !store.tx;
  }

  /** One short transaction carrying the deferred context, for a statement or a small unit of work. */
  async inDeferredTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const ctx = als.getStore()?.ctx;
    if (!ctx) throw new Error('inDeferredTx outside a deferred request');
    return this.client.$transaction(
      async (tx) => {
        await applyContext(tx, ctx);
        return this.runIn(tx, () => fn(tx), ctx);
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
  }

  /** The statement-at-a-time transaction client of deferred mode (see runDeferred). */
  private statementTx(ctx: RequestContext): Tx {
    const run = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
      this.client.$transaction(
        async (tx) => {
          await applyContext(tx, ctx);
          return this.runIn(tx, () => fn(tx), ctx);
        },
        { maxWait: 10_000, timeout: 30_000 },
      );
    const call = (holder: (tx: Tx) => Record<string, unknown> | undefined, method: string, args: unknown[]): Promise<unknown> =>
      run((tx) => {
        const h = holder(tx);
        const m = h?.[method] as ((...a: unknown[]) => Promise<unknown>) | undefined;
        if (typeof m !== 'function') throw new Error(`deferred statement client has no ${method}`);
        return m.apply(h, args);
      });
    const wrap = (target: object): object =>
      new Proxy(target, {
        get: (t, prop) => {
          const value: unknown = Reflect.get(t, prop, t);
          if (typeof prop !== 'string') return value;
          if (typeof value === 'function') {
            // $transaction on the statement client is the one short transaction itself.
            if (prop === '$transaction') return (fn: (tx: Tx) => Promise<unknown>) => run(fn);
            return (...args: unknown[]) => call((tx) => tx as unknown as Record<string, unknown>, prop, args);
          }
          if (value !== null && typeof value === 'object' && !prop.startsWith('$')) {
            // A model delegate: its methods run on the same-named delegate of the short transaction.
            return new Proxy(value, {
              get: (d, method) => {
                const fn: unknown = Reflect.get(d, method, d);
                if (typeof method !== 'string' || typeof fn !== 'function') return fn;
                return (...args: unknown[]) =>
                  call((tx) => (tx as unknown as Record<string, Record<string, unknown>>)[prop], method, args);
              },
            });
          }
          return value;
        },
      });
    return instrumentTx(wrap(this.client) as Tx);
  }

  get inRequestTx(): boolean {
    return als.getStore()?.tx !== undefined;
  }

  /** The context the ambient request transaction began with (undefined outside a request). */
  get requestContext(): RequestContext | undefined {
    return als.getStore()?.ctx;
  }

  /** Runs `fn` with `tx` as the ambient transaction client. */
  runIn<T>(tx: Tx, fn: () => Promise<T>, ctx?: RequestContext): Promise<T> {
    return als.run({ tx, ctx }, fn);
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.client.$disconnect();
    } catch {
      /* the database was never reachable: nothing to close */
    }
  }
}
