import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DbService } from '../db/db.service';
import type { Tx } from '../db/tx';
import { mapDbError } from '../common/db-errors';
import { decodeCursor, encodeCursor, parseLimit } from '../common/cursor';
import { oneParam, type Query } from '../common/query';
import { ProblemException, problems } from '../common/problem';
import { parseIfMatch } from '../common/etag';
import { parse, uuidSchema } from '../common/zod';
import { applyContext, jobContext } from '../common/context';
import type { ZodTypeAny } from 'zod';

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
  column: 'r' | 'j' = 'r',
): Promise<T> {
  if (ownTransaction && !db.inRequestTx) {
    try {
      // In deferred mode (@ExternalCall) the statement still carries the
      // caller's signed context; on a public endpoint there is none and the
      // door runs context-free exactly as before.
      const run = async (tx: Tx) => {
        const rows = await tx.$queryRaw<Record<string, T | null>[]>(sql);
        return rows[0]?.[column] ?? fallback;
      };
      return db.inDeferred
        ? await db.inDeferredTx(run)
        : await db.client.$transaction(run);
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
    const rows = await db.tx.$queryRaw<Record<string, T | null>[]>(sql);
    await db.tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT ${sp}`);
    return rows[0]?.[column] ?? fallback;
  } catch (e) {
    if (e instanceof ProblemException) throw e;
    const p = mapDbError(e);
    if (!p) throw e;
    await db.tx.$executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT ${sp}`);
    throw p;
  }
}

/**
 * The no-savepoint door call (jscpd wave 3): run one statement in the
 * request transaction and return its `r`, mapping database errors the
 * same way everywhere. Services that historically answered a
 * precondition failure with their own detail keep it through
 * `preconditionDetail`; `extra` maps service-specific messages before
 * the shared mapping, exactly as those services did inline.
 */
export abstract class DoorService {
  protected constructor(
    protected readonly db: DbService,
    private readonly doorOpts: {
      preconditionDetail?: string;
      extra?: (msg: string) => ProblemException | null;
    } = {},
  ) {}

  /** The shared problem answers, body parsing and If-Match version every door service uses (jscpd wave 3). */
  protected readonly problems = problems;

  protected parseBody<T extends ZodTypeAny>(schema: T, raw: unknown) {
    return parse(schema, raw);
  }

  protected versionOf(ifMatch: string | undefined): number | null {
    return parseIfMatch(ifMatch);
  }

  protected uuidOf(raw: unknown): string {
    return parse(uuidSchema, raw);
  }

  protected isUuid(value: unknown): boolean {
    return uuidSchema.safeParse(value).success;
  }

  /** The list paging head: limit and cursor of a query, read the same way everywhere. */
  protected pageOf(q: Query, cursorArity: number): { limit: number; cursor: string[] | null } {
    return { limit: parseLimit(oneParam(q, 'limit')), cursor: decodeCursor(oneParam(q, 'cursor'), cursorArity) };
  }

  protected nextCursorOf<T>(rows: T[], limit: number, values: (last: T) => (string | number)[]): string | null {
    const last = rows[limit - 1];
    return rows.length > limit && last ? encodeCursor(values(last).map(String)) : null;
  }

  protected param(q: Query, key: string): string | undefined {
    return oneParam(q, key);
  }

  protected mapError(e: unknown): ProblemException | null {
    return mapDbError(e);
  }

  /** The savepoint door shape: runDbDoor with this service's savepoint name, answering {} when no row answers. */
  protected savepointDoor(savepoint: string, sql: Prisma.Sql): Promise<Record<string, unknown>> {
    return runDbDoor(this.db, savepoint, sql, {});
  }

  protected async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (this.doorOpts.preconditionDetail && /precondition_failed/.test(msg)) {
        throw new ProblemException(412, 'precondition_failed', { detail: this.doorOpts.preconditionDetail });
      }
      const extra = this.doorOpts.extra?.(msg);
      if (extra) throw extra;
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  protected one<T>(sql: Prisma.Sql): Promise<T> {
    return this.run<T>(sql);
  }

  /** The raw `AS r` shape with a fallback, no error mapping (services whose door errors already surface as-is). */
  protected async rawR<T>(sql: Prisma.Sql, fallback: T): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]?.r ?? fallback;
  }

  /** The raw `AS j` shape, no error mapping. */
  protected async rawJ<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
    return rows[0]!.j;
  }

  /** The `AS j` door shape: the JSON value, or null when no row answers. */
  protected async callJ(sql: Prisma.Sql): Promise<unknown> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
      return rows[0]?.j ?? null;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}

/**
 * The injectable database door: the one provider through which a service or
 * guard that only runs door statements reaches the database, instead of
 * injecting DbService itself (the C4 dbServiceFiles ratchet only shrinks;
 * sales-readiness was the first consumer; pmo-risk, pmo-predictive, rollout-plan and pmo-governance follow). It owns no behaviour of its own:
 * every method is the shared door shape above, with the caller's SQL.
 */
@Injectable()
export class DbDoorService extends DoorService {
  constructor(db: DbService) {
    super(db);
  }

  /** Raw rows in the request transaction, no error mapping (door errors surface as-is). */
  async queryRows<T>(sql: Prisma.Sql): Promise<T>;
  async queryRows<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T>;
  async queryRows<T>(sql: Prisma.Sql | TemplateStringsArray, ...values: unknown[]): Promise<T> {
    return this.db.tx.$queryRaw<T>(Array.isArray(sql) ? Prisma.sql(sql as TemplateStringsArray, ...values) : (sql as Prisma.Sql));
  }


  /** Raw execute in the request transaction, no error mapping. */
  async execute(sql: Prisma.Sql): Promise<number>;
  async execute(strings: TemplateStringsArray, ...values: unknown[]): Promise<number>;
  async execute(sql: Prisma.Sql | TemplateStringsArray, ...values: unknown[]): Promise<number> {
    return this.db.tx.$executeRaw(Array.isArray(sql) ? Prisma.sql(sql as TemplateStringsArray, ...values) : (sql as Prisma.Sql));
  }

  /** The database handle for constructing a persisted store owned by its module (the store itself is the door consumer). */
  database(): DbService {
    return this.db;
  }

  /** The savepoint `AS r` door shape with the caller's savepoint name, answering {} when no row answers. */
  callSavepoint(savepoint: string, sql: Prisma.Sql): Promise<Record<string, unknown>> {
    return runDbDoor(this.db, savepoint, sql, {});
  }

  /** The savepoint `AS j` door shape with the caller's savepoint name, answering null when no row answers. */
  callJSavepoint(savepoint: string, sql: Prisma.Sql): Promise<unknown> {
    return runDbDoor(this.db, savepoint, sql, null, false, 'j');
  }

  /** The raw `AS j` shape, typed, no error mapping (door errors surface as-is). */
  async doorJ<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
    return rows[0]!.j;
  }

  /** Raw rows in the request transaction, no error mapping (a plain read, e.g. a user name). */
  async doorRows<T>(sql: Prisma.Sql): Promise<T[]> {
    return this.db.tx.$queryRaw<T[]>(sql);
  }

  /** One audit row through the one audit door (`log_audit_write`), metadata only. */
  async auditWrite(action: string, entity: string, meta: Record<string, unknown>): Promise<void> {
    await this.db.tx.$queryRaw(
      Prisma.sql`SELECT log_audit_write(${action}::text, ${entity}::text, NULL, NULL, ${JSON.stringify(meta)}::jsonb, NULL)`,
    );
  }

  /** The raw `AS j` shape in the request transaction, no error mapping, null when no row answers. */
  async rawDoorJ(sql: Prisma.Sql): Promise<unknown> {
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
    return rows[0]?.j ?? null;
  }

  /** The raw `AS r` shape in the request transaction (the plain client outside one), no error mapping (door errors surface as-is). */
  async rawDoorR<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]!.r;
  }

  /** Raw rows in the request transaction, no error mapping (door errors surface as-is). */
  async rawRows<T>(sql: Prisma.Sql): Promise<T[]> {
    return this.db.tx.$queryRaw<T[]>(sql);
  }

  /** The shared database service, for a counted shared store (e.g. Ai48Store) that owns its own transactions. */
  underlyingDb(): DbService {
    return this.db;
  }

  /** The raw `AS result` shape in the request transaction, no error mapping (door errors surface as-is). */
  async rawDoorResult<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ result: T }[]>(sql);
    return rows[0]!.result;
  }

  /**
   * The `AS r` door in its own transaction after a prepare step: public
   * callback doors whose signed job context the caller sets in prepare
   * before the statement runs. Error mapping is the shared door mapping.
   */
  async doorRInOwnTransaction<T>(prepare: (tx: Tx) => Promise<void>, sql: Prisma.Sql): Promise<T | null> {
    try {
      return await this.db.client.$transaction(async (tx) => {
        await prepare(tx);
        const rows = await tx.$queryRaw<{ r: T }[]>(sql);
        return rows[0]?.r ?? null;
      });
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      throw p;
    }
  }

  /**
   * A void door in its own transaction after a prepare step: the statement
   * runs through $executeRaw, never $queryRaw, so a void result column is
   * never deserialized by the driver adapter. Error mapping is the shared
   * door mapping, exactly like doorRInOwnTransaction.
   */
  async doorExecuteInOwnTransaction(prepare: (tx: Tx) => Promise<void>, sql: Prisma.Sql): Promise<void> {
    try {
      await this.db.client.$transaction(async (tx) => {
        await prepare(tx);
        await tx.$executeRaw(sql);
      });
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      throw p;
    }
  }

  /**
   * A proof-checked session creation in its own transaction: prepare sets
   * the verified context, the proof statement records the sign-in result,
   * the sign-in pause gate is read, the caller creates the session inside
   * the same transaction, and the optional audit statement runs last.
   */
  async proofCheckedSessionInOwnTransaction<T>(
    prepare: (tx: Tx) => Promise<void>,
    proofSql: Prisma.Sql,
    auditSql: Prisma.Sql | null,
    create: () => Promise<T>,
    paused: () => ProblemException,
  ): Promise<T> {
    return this.db.client.$transaction(async (tx) => {
      await prepare(tx);
      await tx.$executeRaw(proofSql);
      return this.db.runIn(tx, async () => {
        const blocked = await tx.$queryRaw<{ b: boolean }[]>`SELECT signin_block_refused() AS b`;
        if (blocked[0]?.b === true) throw paused();
        const session = await create();
        if (auditSql) await tx.$executeRaw(auditSql);
        return session;
      });
    });
  }

  /**
   * Raw rows on the plain client, no request or job context, no error
   * mapping: background passes and public-intake reads that must not
   * inherit an ambient request transaction (its context and row
   * security) read through here instead of adding a raw-query file
   * outside the door (decision 520 area 4).
   */
  async clientRows<T>(sql: Prisma.Sql): Promise<T[]>;
  async clientRows<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]>;
  async clientRows<T>(sql: Prisma.Sql | TemplateStringsArray, ...values: unknown[]): Promise<T[]> {
    return this.db.client.$queryRaw<T[]>(Array.isArray(sql) ? Prisma.sql(sql as TemplateStringsArray, ...values) : (sql as Prisma.Sql));
  }

  /** Run pass while holding pg_try_advisory_xact_lock(key) in its own
   *  transaction for the whole pass; returns false when another process
   *  holds the lock. The pass keeps its own connections/transactions. */
  async withAdvisoryLock(key: number, pass: () => Promise<unknown>): Promise<boolean> {
    let ran = false;
    await this.db.client.$transaction(async (tx) => {
      const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(${key}::bigint) AS ok`;
      if (!lock[0]?.ok) return;
      ran = true;
      await pass();
    }, { maxWait: 10_000, timeout: 1_800_000 });
    return ran;
  }

  /**
   * The raw `AS j` shape in its own transaction after a prepare step, no
   * error mapping (door errors surface as-is): job-context doors whose
   * callers catch and log the database error themselves, exactly as the
   * inline own-transaction call did.
   */
  async rawDoorJInOwnTransaction<T>(prepare: (tx: Tx) => Promise<void>, sql: Prisma.Sql): Promise<T> {
    return this.db.client.$transaction(async (tx) => {
      await prepare(tx);
      const rows = await tx.$queryRaw<{ j: T }[]>(sql);
      return rows[0]!.j;    });
  }

  /**
   * The `AS j` door in its own transaction after a prepare step: public
   * callback doors whose signed state is the proof, where the caller sets
   * the job context in prepare before the statement runs.
   */
  async doorJInOwnTransaction<T>(prepare: (tx: Tx) => Promise<void>, sql: Prisma.Sql): Promise<T | null> {
    try {
      return await this.db.client.$transaction(async (tx) => {
        await prepare(tx);
        const rows = await tx.$queryRaw<{ j: T }[]>(sql);
        return rows[0]?.j ?? null;
      });
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      throw p;
    }
  }

  /**
   * One `AS n` door statement in its own transaction under the verified
   * context of a background job (the gate inside the database function
   * sees via = job and the job name), for loop services that reach the
   * database through this door instead of injecting DbService itself.
   */
  async jobDoorN(jobName: string, sql: Prisma.Sql): Promise<number> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext(jobName));
      const rows = await tx.$queryRaw<{ n: number }[]>(sql);
      return rows[0]!.n;
    });
  }

  /** The `AS j` twin of jobDoorN: one jsonb door statement under the verified context of a background job. */
  async jobDoorJ<T>(jobName: string, sql: Prisma.Sql): Promise<T> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext(jobName));
      const rows = await tx.$queryRaw<{ j: T }[]>(sql);
      return rows[0]!.j;
    });
  }

  /**
   * A gate check that must commit its refusal record even though the caller
   * then refuses: prepare (the verified context) and the `AS j` check run in
   * their own short transaction, and when the check answers allowed=false the
   * record statement the caller builds from that answer runs best-effort in
   * the same transaction before it commits.
   */
  async gateJInOwnTransaction(
    prepare: (tx: Tx) => Promise<void>,
    checkSql: Prisma.Sql,
    recordSql: (gate: { allowed?: boolean; reason?: string | null }) => Prisma.Sql,
  ): Promise<{ allowed?: boolean; reason?: string | null } | undefined> {
    return this.db.client.$transaction(async (tx) => {
      await prepare(tx);
      const rows = await tx.$queryRaw<{ j: { allowed?: boolean; reason?: string | null } }[]>(checkSql);
      const gate = rows[0]?.j;
      if (gate?.allowed === false) {
        try {
          await tx.$queryRaw(recordSql(gate));
        } catch {
          /* the refusal stands even if recording fails */
        }
      }
      return gate;
    });
  }

  /**
   * The app_actor_is_admin judgement in its own short transaction, for a route guard:
   * guards run before the request transaction exists, so the caller prepares the
   * verified context (applyContext) inside this transaction and the same database
   * judgement the in-request AccessService applies answers here, before any
   * interceptor (for example a multipart upload) streams a body.
   */
  async isAdminInOwnTransaction(
    prepare: (tx: Tx) => Promise<void>,
    module: string,
    action: string,
  ): Promise<boolean> {
    return this.db.client.$transaction(async (tx) => {
      await prepare(tx);
      const rows = await tx.$queryRaw<{ ok: boolean }[]>`SELECT app_actor_is_admin(${module}, ${action}::"PermissionAction") AS ok`;
      return rows[0]?.ok === true;
    });
  }
}
