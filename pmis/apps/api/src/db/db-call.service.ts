import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../common/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { DbService } from './db.service';
import type { Tx } from './tx';
import { assertAskInternalParty, assertAskPortfolioMember, assertAskProjectMember, type AskProjectScopedRecord } from '../ask/ask-contract';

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

  /** Door read returning the definer function's json answer (`j`), in the request transaction. */
  async doorJson<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
    return rows[0]!.j;
  }

  /** Row-returning read on a caller-owned transaction (a job pass that opened its own). */
  async rowsIn<T>(tx: Tx, sql: Prisma.Sql): Promise<T[]> {
    return tx.$queryRaw<T[]>(sql);
  }

  /** Door call inside a savepoint: a database refusal maps to the shared problem shape and keeps the transaction usable. */
  async guardedRows<T>(sql: Prisma.Sql): Promise<T[]> {
    await this.db.tx.$executeRaw`SAVEPOINT db_door_call`;
    try {
      const rows = await this.db.tx.$queryRaw<T[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT db_door_call`;
      return rows;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT db_door_call`;
      throw p;
    }
  }

  /**
   * A caller-owned plain-client transaction through the door (a job pass
   * that must not join a request transaction): the transaction owner stays
   * in db/, so a new job service adds no DbService file to the ratchet.
   */
  async clientTransaction<T>(
    fn: (tx: Tx) => Promise<T>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<T> {
    return this.db.client.$transaction(fn, options);
  }

  /** Runs `fn` with `tx` as the ambient transaction client, through the door. */
  runIn<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
    return this.db.runIn(tx, fn);
  }

  /** Single JSON result value (the `j` column) through the same door. */
  async json<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.rows<{ j: T }>(sql);
    return rows[0]!.j;
  }

  /** Single JSON result value, or the fallback when the door returns no row. */
  async jsonOr<T>(sql: Prisma.Sql, fallback: T): Promise<T> {
    const rows = await this.rows<{ j: T }>(sql);
    return rows[0]?.j ?? fallback;
  }

  /** Single result value (the `r` column) through the same door. */
  async result<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.rows<{ r: T }>(sql);
    return rows[0]!.r;
  }

  /**
   * Single result value (the `r` column) on the plain client, outside any
   * request transaction: the session-less doors (the signed mail bounce
   * webhook, its configuration and secret reads) and audit writes that must
   * survive the request transaction rolling back (a refused build attempt).
   * The definer function itself is the guard; no session context is carried.
   */
  async clientResult<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.client.$queryRaw<{ r: T }[]>(sql);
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
 * The numeric door result on a caller-owned transaction (a recorded job's
 * transaction, which is not the ambient request transaction): the statement
 * runs here in db/, the one SQL door, so the job's service adds no raw-query
 * file outside db/engines (decision 520 area 4). Returns the `n` column as a
 * number, 0 when the door answered no row.
 */
export async function readDoorNumber(tx: Pick<Tx, '$queryRaw'>, sql: Prisma.Sql): Promise<number> {
  const rows = await tx.$queryRaw<{ n: bigint | number }[]>(sql);
  return Number(rows[0]?.n ?? 0);
}

/**
 * The session-less door read: a definer function that answers with no session
 * (for example pdf_engine_cfg() for the public health check) is read here, in
 * the one SQL door file, so callers outside db/ never add a new raw-query
 * file to the C4 ratchet. Returns the door's json answer, or undefined when
 * the door answered no row; the caller decides how a missing answer fails.
 */
export async function readSessionlessDoorJson<T>(db: RawDoorDb, sql: Prisma.Sql): Promise<T | undefined> {
  const rows = await db.tx.$queryRaw<{ j: T }[]>(sql);
  return rows[0]?.j;
}

/**
 * PMO39 Ask project-scope probes: the raw SQL behind the one Ask contract
 * lives here in db/ (the SQL door), not in ask/ask-contract.ts, which keeps
 * only the pure rules. The queries (Prisma.sql tagged templates, ADR 0003),
 * their bound values and the one membership
 * refusal are unchanged; every Ask door runs these on its request
 * transaction, so actor and row security apply beneath.
 */
/** Membership probe: the project exists and the caller is a System Admin or a project member. */
export function askProjectMemberQuery(projectId: string): Prisma.Sql {
  return Prisma.sql`SELECT EXISTS (
             SELECT 1 FROM projects p
             WHERE p.id = ${projectId}::uuid
               AND (public.app_actor_is_system_admin()
                    OR EXISTS (SELECT 1 FROM project_members pm
                               WHERE pm.project_id = p.id AND pm.user_id = public.app_actor()))
           ) AS ok`;
}

/**
 * Which of the given record ids belong to the project, as `source:id`
 * keys. A record reaches the answer only through its site's project;
 * register records answer to both their row id and their entity id
 * (the meetings group names the entity). Row security still applies
 * beneath: this only narrows what the caller could already read.
 */
export function askProjectScopeQuery(
  projectId: string,
  ids: readonly string[],
): Prisma.Sql {
  const idList = [...ids];
  return Prisma.sql`SELECT 'site:' || s.id::text AS k FROM sites s
             WHERE s.project_id = ${projectId}::uuid AND s.id::text = ANY(${idList}::text[])
           UNION
           SELECT 'register:' || r.id::text FROM register_records r
             JOIN sites s ON s.id = r.site_id
             WHERE s.project_id = ${projectId}::uuid AND r.id::text = ANY(${idList}::text[])
           UNION
           SELECT 'register:' || r.entity_id::text FROM register_records r
             JOIN sites s ON s.id = r.site_id
             WHERE s.project_id = ${projectId}::uuid AND r.entity_id::text = ANY(${idList}::text[])
           UNION
           SELECT 'document:' || f.id::text FROM document_files f
             JOIN document_slots sl ON sl.id = f.slot_id
             JOIN sites s ON s.id = sl.site_id
             WHERE s.project_id = ${projectId}::uuid AND f.id::text = ANY(${idList}::text[])
           UNION
           SELECT 'task:' || t.id::text FROM task_instances t
             JOIN sites s ON s.id = t.site_id
             WHERE s.project_id = ${projectId}::uuid AND t.id::text = ANY(${idList}::text[])
           UNION
           SELECT 'snag:' || sg.id::text FROM snags sg
             JOIN sites s ON s.id = sg.site_id
             WHERE s.project_id = ${projectId}::uuid AND sg.id::text = ANY(${idList}::text[])`;
}

/** Structural slice of the request transaction the project-scope probes run on (actor + row security beneath). */
export type AskProjectQueryTx = Pick<Tx, '$queryRaw'>;

/** PMO39: the named project exists and the caller is a member (or System Admin), else the one 403 — identical on every door. */
export async function assertAskProjectScope(tx: AskProjectQueryTx, projectId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ ok: boolean }[]>(askProjectMemberQuery(projectId));
  assertAskProjectMember(rows[0]?.ok === true);
}

/** PMO39: the `source:id` keys of these records that belong to the project. */
export async function askProjectRecordKeys(
  tx: AskProjectQueryTx,
  projectId: string,
  records: readonly AskProjectScopedRecord[],
): Promise<Set<string>> {
  if (!records.length) return new Set();
  const rows = await tx.$queryRaw<{ k: string }[]>(askProjectScopeQuery(projectId, records.map((r) => r.id)));
  return new Set(rows.map((r) => r.k));
}

/**
 * Portfolio-scope probes for the one Ask contract, mirroring the PMO39
 * project probes above: membership is pmo_portfolio_members (or System
 * Admin), and a record belongs to the portfolio only through its site's
 * project (pmo_portfolio_projects). Row security still applies beneath:
 * this only narrows what the caller could already read, so one
 * portfolio's records never reach another portfolio's answer.
 */
/** Membership probe: the portfolio exists and the caller is a System Admin or a portfolio member. */
export function askPortfolioMemberQuery(portfolioId: string): Prisma.Sql {
  return Prisma.sql`SELECT EXISTS (
             SELECT 1 FROM pmo_portfolios pf
             WHERE pf.id = ${portfolioId}::uuid
               AND (public.app_actor_is_system_admin()
                    OR EXISTS (SELECT 1 FROM pmo_portfolio_members pm
                               WHERE pm.portfolio_id = pf.id AND pm.user_id = public.app_actor()))
           ) AS ok`;
}

/** Which of the given record ids belong to the portfolio, as `source:id` keys. */
export function askPortfolioScopeQuery(
  portfolioId: string,
  ids: readonly string[],
): Prisma.Sql {
  const idList = [...ids];
  return Prisma.sql`SELECT 'site:' || s.id::text AS k FROM sites s
             JOIN pmo_portfolio_projects pp ON pp.project_id = s.project_id
             WHERE pp.portfolio_id = ${portfolioId}::uuid AND s.id::text = ANY(${idList}::text[])
           UNION
           SELECT 'register:' || r.id::text FROM register_records r
             JOIN sites s ON s.id = r.site_id
             JOIN pmo_portfolio_projects pp ON pp.project_id = s.project_id
             WHERE pp.portfolio_id = ${portfolioId}::uuid AND r.id::text = ANY(${idList}::text[])
           UNION
           SELECT 'register:' || r.entity_id::text FROM register_records r
             JOIN sites s ON s.id = r.site_id
             JOIN pmo_portfolio_projects pp ON pp.project_id = s.project_id
             WHERE pp.portfolio_id = ${portfolioId}::uuid AND r.entity_id::text = ANY(${idList}::text[])
           UNION
           SELECT 'document:' || f.id::text FROM document_files f
             JOIN document_slots sl ON sl.id = f.slot_id
             JOIN sites s ON s.id = sl.site_id
             JOIN pmo_portfolio_projects pp ON pp.project_id = s.project_id
             WHERE pp.portfolio_id = ${portfolioId}::uuid AND f.id::text = ANY(${idList}::text[])
           UNION
           SELECT 'task:' || t.id::text FROM task_instances t
             JOIN sites s ON s.id = t.site_id
             JOIN pmo_portfolio_projects pp ON pp.project_id = s.project_id
             WHERE pp.portfolio_id = ${portfolioId}::uuid AND t.id::text = ANY(${idList}::text[])
           UNION
           SELECT 'snag:' || sg.id::text FROM snags sg
             JOIN sites s ON s.id = sg.site_id
             JOIN pmo_portfolio_projects pp ON pp.project_id = s.project_id
             WHERE pp.portfolio_id = ${portfolioId}::uuid AND sg.id::text = ANY(${idList}::text[])`;
}

/** The named portfolio exists and the caller is a member (or System Admin), else the one 403 — identical on every door. */
export async function assertAskPortfolioScope(tx: AskProjectQueryTx, portfolioId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ ok: boolean }[]>(askPortfolioMemberQuery(portfolioId));
  assertAskPortfolioMember(rows[0]?.ok === true);
}

/** The `source:id` keys of these records that belong to the portfolio. */
export async function askPortfolioRecordKeys(
  tx: AskProjectQueryTx,
  portfolioId: string,
  records: readonly AskProjectScopedRecord[],
): Promise<Set<string>> {
  if (!records.length) return new Set();
  const rows = await tx.$queryRaw<{ k: string }[]>(askPortfolioScopeQuery(portfolioId, records.map((r) => r.id)));
  return new Set(rows.map((r) => r.k));
}

/**
 * Item 131: the caller's active role codes, resolved inside the request
 * transaction from the signed database context — never from client input.
 * Every Ask door runs the one external-party refusal on these before any
 * record read, queueing or model call, deterministic intents included.
 */
export async function assertAskCallerInternal(tx: AskProjectQueryTx): Promise<void> {
  const rows = await tx.$queryRaw<{ roles: string[] | null }[]>(Prisma.sql`
    SELECT ARRAY(SELECT DISTINCT r.code FROM public.user_role_assignments a
        JOIN public.roles r ON r.id = a.role_id
        WHERE a.user_id = public.app_actor() AND a.valid_from <= now()
          AND (a.valid_to IS NULL OR a.valid_to > now()) ORDER BY 1) AS roles`);
  assertAskInternalParty(rows[0]?.roles ?? []);
}
