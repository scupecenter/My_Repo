import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../common/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { DbService } from './db.service';

/**
 * The one SQL door: a definer-function call inside a savepoint, so a database
 * refusal keeps the request transaction usable and maps to the same problem
 * shape everywhere. Owned in db/ (the transaction owner); callers in any
 * folder inject this instead of borrowing another feature service.
 */
@Injectable()
export class DbCallService {
  constructor(private readonly db: DbService) {}

  /** Row-returning read through the same door, for definer functions that return a set of rows instead of one result value. */
  async rows<T>(sql: Prisma.Sql): Promise<T[]> {
    return this.db.tx.$queryRaw<T[]>(sql);
  }

  async call<T>(auth: AuthContext, sql: Prisma.Sql, claimedRef?: (id: string) => Promise<unknown>): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT reg_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      const r = rows[0]?.r;
      if (r === undefined || r === null) throw new ProblemException(500, 'internal_error', {});
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT reg_call`;
      return r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT reg_call`;
      if (p.code === 'step_up_required') {
        throw new ProblemException(401, 'step_up_required', {
          detail: 'Confirm your password to continue.',
          step_up_method: auth.session.authMethod === 'local' ? 'password' : 'm365',
        });
      }
      if (p.code === 'already_claimed' && claimedRef) {
        const id = (p.opts.extra?.claimed_by as { id?: string } | undefined)?.id;
        const ref = id ? await claimedRef(id) : undefined;
        if (ref) throw new ProblemException(409, 'already_claimed', { ...p.opts, extra: { claimed_by: ref } });
      }
      throw p;
    }
  }
}
