import { Prisma } from '../generated/prisma/client';
import type { DbService } from '../db/db.service';
import { mapDbError } from './db-errors';
import { ProblemException } from './problem';

/**
 * One owner for the database-door call (jscpd wave 2): run one door
 * statement and return its `r`, mapping database errors the same way
 * everywhere. Inside a request transaction a savepoint keeps a database
 * error from aborting the request; public endpoints run without a
 * request transaction (a SAVEPOINT there is an error), so with
 * `ownTransaction` the statement runs in its own transaction instead.
 * The savepoint name is an internal constant, never caller input.
 */
export async function runDbDoor<T>(
  db: DbService,
  savepoint: string,
  sql: Prisma.Sql,
  fallback: T,
  ownTransaction = false,
): Promise<T> {
  if (ownTransaction && !db.inRequestTx) {
    try {
      return await db.client.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ r: T | null }[]>(sql);
        return rows[0]?.r ?? fallback;
      });
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      throw p;
    }
  }
  const sp = Prisma.raw(savepoint);
  await db.tx.$executeRaw(Prisma.sql`SAVEPOINT ${sp}`);
  try {
    const rows = await db.tx.$queryRaw<{ r: T | null }[]>(sql);
    await db.tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT ${sp}`);
    return rows[0]?.r ?? fallback;
  } catch (e) {
    if (e instanceof ProblemException) throw e;
    const p = mapDbError(e);
    if (!p) throw e;
    await db.tx.$executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT ${sp}`);
    throw p;
  }
}
