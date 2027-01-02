import { describe, expect, it } from 'vitest';
import { DbService } from '../src/db/db.service';
import type { RequestContext } from '../src/common/context';

/**
 * @ExternalCall handlers run with no open transaction (the external answer
 * must not hold a pooled connection); each database statement opens its own
 * short transaction that begins with the same signed context. Proven here
 * with a fake client: no database is touched.
 */
describe('deferred external-call transactions', () => {
  it('runs each statement in its own context-carrying transaction and holds none between them', async () => {
    const db = new DbService({
      contextKey: 'a'.repeat(64),
      databaseUrl: 'postgresql://u:p@127.0.0.1:1/db',
      dbPoolSize: 2,
    } as never);
    const events: string[] = [];
    const fakeTx = {
      $queryRaw: async (strings: TemplateStringsArray) => {
        const sql = strings.join('?');
        if (sql.includes('txid_current')) return [{ txid: '7' }];
        if (sql.includes('app_begin')) {
          events.push('app_begin');
          return [{ ctx: {} }];
        }
        events.push('statement');
        return [{ r: 1 }];
      },
      users: {
        findMany: async () => {
          events.push('delegate');
          return [];
        },
      },
    };
    let open = 0;
    (db as unknown as { client: unknown }).client = {
      $queryRaw: fakeTx.$queryRaw,
      users: fakeTx.users,
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
        open += 1;
        events.push('begin');
        try {
          return await fn(fakeTx);
        } finally {
          open -= 1;
          events.push('commit');
        }
      },
    };
    const ctx = { ip: null, userAgent: null, requestId: 'r1', userId: null } as RequestContext;
    await db.runDeferred(ctx, async () => {
      expect(db.inDeferred).toBe(true);
      expect(db.inRequestTx).toBe(false);
      expect(db.requestContext).toBe(ctx);
      expect(open).toBe(0); // the external call would run here, holding no connection
      await db.tx.$queryRaw`SELECT 1 AS r`;
      expect(open).toBe(0);
      await (db.tx as unknown as { users: { findMany: () => Promise<unknown[]> } }).users.findMany();
      expect(open).toBe(0);
    });
    expect(events).toEqual([
      'begin', 'app_begin', 'statement', 'commit',
      'begin', 'app_begin', 'delegate', 'commit',
    ]);
    await db.onModuleDestroy();
  });
});
