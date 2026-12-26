import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../common/auth.types';
import { applyContext, jobContext } from '../common/context';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { applyContext, jobContext } from '../common/context';
import { DbService } from './db.service';
import type { Tx } from './tx';
import { assertAskInternalCaller, assertAskProjectMember, type AskProjectScopedRecord } from '../common/ask-contract';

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

  /**
   * One definer-function statement as a named background job: a short
   * transaction carrying the signed job context (migration 0069), so a
   * job-only door (for example external_monitor_record) checks the job name
   * in the database exactly as it would for an inline job transaction.
   */
  async jobRows<T>(jobName: string, sql: Prisma.Sql): Promise<T[]> {
    return this.db.client.$transaction(async (tx: Tx) => {
      await applyContext(tx, jobContext(jobName));
      return tx.$queryRaw<T[]>(sql);
    });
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

  /** One definer-function call in its own transaction under the signed job context, for job-only doors (for example jira_mirror_upsert). Returns the first column of the first row. */
  async jobCall<T>(jobName: string, sql: Prisma.Sql): Promise<T> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext(jobName));
      const rows = await tx.$queryRaw<Record<string, T>[]>(sql);
      return Object.values(rows[0] ?? {})[0] as T;
    });
  }

  /** One statement under a signed job context in its own transaction, for doors that refuse any other context (for example the Slack event lookups). */
  async jobRows<T>(jobName: string, sql: Prisma.Sql): Promise<T[]> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext(jobName));
      return tx.$queryRaw<T[]>(sql);
    });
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
 * lives here in db/ (the SQL door), not in common/ask-contract.ts, which keeps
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
 * Item 131 external isolation, resolved server-side on the request
 * transaction: the caller's active role assignments plus the guest flags
 * the session already proved. Every Ask door runs this FIRST -- before
 * queueing, clarification, deterministic engines, record reads or model
 * calls -- so a contractor/vendor/guest never reaches any of them.
 * Fail-closed: a caller with no resolvable actor is refused. Returns the
 * server-resolved active role codes so the caller can run the AI capability
 * registry gate (layer x capability x role) on the same resolution, with no
 * second role query and never a role taken from the request body.
 */
export async function assertAskCallerInternal(
  tx: AskProjectQueryTx,
  auth: AuthContext,
): Promise<string[]> {
  if (auth.state?.guest || auth.state?.externalGuest) assertAskInternalCaller(['guest_access']);
  const rows = await tx.$queryRaw<{ roles: string[] | null; actor: string | null }[]>(Prisma.sql`
    SELECT public.app_actor()::text AS actor,
      ARRAY(SELECT DISTINCT r.code FROM public.user_role_assignments a
        JOIN public.roles r ON r.id = a.role_id
        WHERE a.user_id = public.app_actor() AND a.valid_from <= now()
          AND (a.valid_to IS NULL OR a.valid_to > now()) ORDER BY 1) AS roles`);
  if (!rows[0]?.actor) assertAskInternalCaller(['external']);
  const roles = rows[0]?.roles ?? [];
  assertAskInternalCaller(roles);
  return roles;
}

/**
 * Item 131 portfolio scope for one Ask request, resolved and isolated by
 * the ask_portfolio_scope definer door (999694): a named portfolio needs
 * portfolio membership (or System Admin); a named project needs project
 * membership and yields its one portfolio (null while unassigned); both
 * named must agree. Unscoped questions resolve to null without a call.
 * The result rides every audit row of the request.
 */
export async function resolveAskPortfolioId(
  tx: AskProjectQueryTx,
  scope: { project_id?: string; portfolio_id?: string },
): Promise<string | null> {
  if (!scope.project_id && !scope.portfolio_id) return null;
  const rows = await tx.$queryRaw<{ portfolio_id: string | null }[]>(Prisma.sql`
    SELECT public.ask_portfolio_scope(${scope.project_id ?? null}::uuid, ${scope.portfolio_id ?? null}::uuid)::text AS portfolio_id`);
  return rows[0]?.portfolio_id ?? null;
}

/** Item 131: the `source:id` keys of these records that belong to the
 * portfolio, from the ask_portfolio_record_keys definer door (999694),
 * which re-proves portfolio membership for the signed-in actor. */
export async function askPortfolioRecordKeys(
  tx: AskProjectQueryTx,
  portfolioId: string,
  records: readonly AskProjectScopedRecord[],
): Promise<Set<string>> {
  if (!records.length) return new Set();
  const rows = await tx.$queryRaw<{ k: string[] | null }[]>(Prisma.sql`
    SELECT public.ask_portfolio_record_keys(${portfolioId}::uuid, ${records.map((r) => r.id)}::text[]) AS k`);
  return new Set(rows[0]?.k ?? []);
}
