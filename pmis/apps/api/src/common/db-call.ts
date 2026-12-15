import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import type { DbService } from '../db/db.service';
import { mapDbError } from './db-errors';
import { ProblemException } from './problem';
import { userRefs, type UserRefDto } from './user-refs';

/**
 * One database function call that answers { r }: the database decides, and a savepoint keeps the request
 * transaction usable after a refusal. The one owner of this call shape; registers and document text both use it.
 */
export async function callDbFunction<T>(db: DbService, auth: AuthContext, sql: Prisma.Sql): Promise<T> {
  await db.tx.$executeRaw`SAVEPOINT reg_call`;
  try {
    const rows = await db.tx.$queryRaw<{ r: T }[]>(sql);
    const r = rows[0]?.r;
    if (r === undefined || r === null) throw new ProblemException(500, 'internal_error', {});
    await db.tx.$executeRaw`RELEASE SAVEPOINT reg_call`;
    return r;
  } catch (e) {
    if (e instanceof ProblemException) throw e;
    const p = mapDbError(e);
    if (!p) throw e;
    await db.tx.$executeRaw`ROLLBACK TO SAVEPOINT reg_call`;
    if (p.code === 'step_up_required') {
      throw new ProblemException(401, 'step_up_required', {
        detail: 'Confirm your password to continue.',
        step_up_method: auth.session.authMethod === 'local' ? 'password' : 'm365',
      });
    }
    if (p.code === 'already_claimed') {
      const id = (p.opts.extra?.claimed_by as { id?: string } | undefined)?.id;
      const ref: UserRefDto | undefined = id ? (await userRefs(db.tx, [id])).get(id) : undefined;
      if (ref) throw new ProblemException(409, 'already_claimed', { ...p.opts, extra: { claimed_by: ref } });
    }
    throw p;
  }
}
