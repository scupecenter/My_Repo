import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { APP_CONFIG, AppConfig } from '../config/config';
import type { RequestContext } from '../common/context';
import { parseContextKey, setContextKey } from '../common/session-context';
import { instrumentTx } from '../common/api-perf';

import type { Tx } from './tx';

export type { Tx } from './tx';

interface TxStore {
  tx: Tx;
  /** The context the transaction began with (migration 0069), so a side transaction of the same request can begin the same one. */
  ctx?: RequestContext;
}
const als = new AsyncLocalStorage<TxStore>();

/**
 * The only door to the database. Inside a request, `tx` is the request transaction that already carries
 * the verified session context (app_begin, migration 0069). Outside one it is the plain client.
 */
/** The URL with `connection_limit` set to the configured pool size, unless the URL already names one (an explicit URL setting wins). */
export function withPoolSize(url: string, size: number | undefined): string {
  if (size === undefined) return url;
  try {
    const u = new URL(url);
    if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', String(size));
    return u.toString();
  } catch {
    return url;
  }
}

@Injectable()
export class DbService implements OnModuleDestroy {
  readonly client: PrismaClient;
  private readonly pool: Pool;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const key = parseContextKey(config.contextKey);
    if (!key) throw new Error('SHAM_CONTEXT_KEY is missing or not 64 hex characters');
    setContextKey(key);
    // Prisma 7: the connection goes through a driver adapter. The pool size is
    // the pg Pool `max` (withPoolSize still appends `connection_limit` to the
    // URL for the existing unit test; pg ignores that parameter). The 5 s
    // connect timeout matches the Prisma 6 engine default (pg defaults to 0,
    // no timeout). Prisma 7 removed `$on('error')` and the `log` event
    // emission, so errors are only thrown to the caller (the problem filter
    // turns them into answers); nothing extra is written to stderr, which
    // also retires the wf:/matrix: suppression the old handler did.
    this.pool = new Pool({
      connectionString: withPoolSize(config.databaseUrl, config.dbPoolSize),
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
    // 11987: inside a measured request the transaction client is instrumented
    // (query count, database time, N+1 shapes); outside one it is untouched.
    return instrumentTx(als.getStore()?.tx ?? this.client);
  }

  get inRequestTx(): boolean {
    return als.getStore() !== undefined;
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
