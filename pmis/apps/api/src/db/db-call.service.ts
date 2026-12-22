import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../common/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { DbService } from './db.service';
import type { Tx } from './tx';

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

  /** One door statement answering json in its `j` column (the versioned-setting and catalogue doors). */
  async json<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.rows<{ j: T }>(sql);
    return rows[0]!.j;
  }

  /** The json door with a fallback when the door answers no row (catalogue lists). */
  async jsonOr<T>(sql: Prisma.Sql, fallback: T): Promise<T> {
    const rows = await this.rows<{ j: T }>(sql);
    return rows[0]?.j ?? fallback;
  }

  /** One door statement answering its value in its `r` column (the step-up setting doors). */
  async result<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.rows<{ r: T }>(sql);
    return rows[0]!.r;
  }

  async call<T>(auth: AuthContext, sql: Prisma.Sql, claimedRef?: (id: string) => Promise<unknown>): Promise<T> {
    // In deferred mode (@ExternalCall: no request transaction is open) the
    // savepoint, the call and its release/rollback must still run in ONE
    // short transaction: statement-at-a-time, the savepoint would be
    // committed away before the call and RELEASE would find nothing.
    if (this.db.inDeferred) return this.db.inDeferredTx((tx) => this.callIn(tx, auth, sql, claimedRef));
    return this.callIn(this.db.tx, auth, sql, claimedRef);
  }

  private async callIn<T>(tx: Tx, auth: AuthContext, sql: Prisma.Sql, claimedRef?: (id: string) => Promise<unknown>): Promise<T> {
    await tx.$executeRaw`SAVEPOINT reg_call`;
    try {
      const rows = await tx.$queryRaw<{ r: T }[]>(sql);
      const r = rows[0]?.r;
      if (r === undefined || r === null) throw new ProblemException(500, 'internal_error', {});
      await tx.$executeRaw`RELEASE SAVEPOINT reg_call`;
      return r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT reg_call`;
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

  /** One `AS j` door statement on a caller-owned transaction (the durable job enqueue joining the business write). */
  async jsonOnTx<T>(tx: Tx, sql: Prisma.Sql): Promise<T> {
    const rows = await tx.$queryRaw<{ j: T }[]>(sql);
    return rows[0]!.j;
  }

  /**
   * One `AS j` door statement in its own transaction after a prepare step
   * (the durable job worker doors: prepare applies the signed job context,
   * so the database caller check sees the job, never a bare connection).
   */
  async jsonInOwnTransaction<T>(prepare: (tx: Tx) => Promise<void>, sql: Prisma.Sql): Promise<T> {
    return this.db.client.$transaction(async (tx) => {
      await prepare(tx as Tx);
      const rows = await tx.$queryRaw<{ j: T }[]>(sql);
      return rows[0]!.j;
    });
  }

  /** Row-returning door statement in its own transaction after a prepare step (the durable job claim). */
  async rowsInOwnTransaction<T>(prepare: (tx: Tx) => Promise<void>, sql: Prisma.Sql): Promise<T[]> {
    return this.db.client.$transaction(async (tx) => {
      await prepare(tx as Tx);
      return tx.$queryRaw<T[]>(sql);
    });
  }
}

/** A database handle whose transaction can run the raw door call below. */
export type RawDoorDb = { tx: Pick<Tx, '$queryRaw'> };

/**
 * The session-less door read: a definer function that answers with no session
 * (for example pdf_engine_cfg() for the public health check) is read here, in
 * the one SQL door file, so callers outside db/ never add a new raw-query
 * file to the C4 ratchet. Returns the door's json answer, or undefined when
 * the door answered no row; the caller decides how a missing answer fails.
 */
/**
 * The door read for services split out of a counted raw-query file: run one
 * definer-function statement in the request transaction and return its `j`,
 * exactly as the inline `one(db.tx.$queryRaw...)` unwrap did, so the split
 * file adds no new raw-query file to the C4 ratchet.
 */
export async function readDoorJson<T>(db: RawDoorDb, sql: Prisma.Sql): Promise<T> {
  const rows = await db.tx.$queryRaw<{ j: T }[]>(sql);
  return rows[0]!.j;
}

export async function readSessionlessDoorJson<T>(db: RawDoorDb, sql: Prisma.Sql): Promise<T | undefined> {
  const rows = await db.tx.$queryRaw<{ j: T }[]>(sql);
  return rows[0]?.j;
}
