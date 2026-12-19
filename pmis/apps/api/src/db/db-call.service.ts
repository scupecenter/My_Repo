import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../common/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { DbService } from './db.service';
import { assertAskProjectMember, type AskProjectScopedRecord } from '../ask/ask-contract';

/**
 * The one SQL door: a definer-function call inside a savepoint, so a database
 * refusal keeps the request transaction usable and maps to the same problem
 * shape everywhere. Owned in db/ (the transaction owner); callers in any
 * folder inject this instead of borrowing another feature service.
 */
@Injectable()
export class DbCallService {
  constructor(private readonly db: DbService) {}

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

/**
 * PMO39 Ask project-scope probes: the raw SQL behind the one Ask contract
 * lives here in db/ (the SQL door), not in ask/ask-contract.ts, which keeps
 * only the pure rules. The query text, bound values and the one membership
 * refusal are unchanged; every Ask door runs these on its request
 * transaction, so actor and row security apply beneath.
 */
/** Membership probe: the project exists and the caller is a System Admin or a project member. */
export function askProjectMemberQuery(projectId: string): { text: string; values: unknown[] } {
  return {
    text: `SELECT EXISTS (
             SELECT 1 FROM projects p
             WHERE p.id = $1::uuid
               AND (public.app_actor_is_system_admin()
                    OR EXISTS (SELECT 1 FROM project_members pm
                               WHERE pm.project_id = p.id AND pm.user_id = public.app_actor()))
           ) AS ok`,
    values: [projectId],
  };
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
): { text: string; values: unknown[] } {
  return {
    text: `SELECT 'site:' || s.id::text AS k FROM sites s
             WHERE s.project_id = $1::uuid AND s.id::text = ANY($2::text[])
           UNION
           SELECT 'register:' || r.id::text FROM register_records r
             JOIN sites s ON s.id = r.site_id
             WHERE s.project_id = $1::uuid AND r.id::text = ANY($2::text[])
           UNION
           SELECT 'register:' || r.entity_id::text FROM register_records r
             JOIN sites s ON s.id = r.site_id
             WHERE s.project_id = $1::uuid AND r.entity_id::text = ANY($2::text[])
           UNION
           SELECT 'document:' || f.id::text FROM document_files f
             JOIN document_slots sl ON sl.id = f.slot_id
             JOIN sites s ON s.id = sl.site_id
             WHERE s.project_id = $1::uuid AND f.id::text = ANY($2::text[])
           UNION
           SELECT 'task:' || t.id::text FROM task_instances t
             JOIN sites s ON s.id = t.site_id
             WHERE s.project_id = $1::uuid AND t.id::text = ANY($2::text[])
           UNION
           SELECT 'snag:' || sg.id::text FROM snags sg
             JOIN sites s ON s.id = sg.site_id
             WHERE s.project_id = $1::uuid AND sg.id::text = ANY($2::text[])`,
    values: [projectId, [...ids]],
  };
}

/** Structural slice of the request transaction the project-scope probes run on (actor + row security beneath). */
export interface AskProjectQueryTx {
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
}

/** PMO39: the named project exists and the caller is a member (or System Admin), else the one 403 — identical on every door. */
export async function assertAskProjectScope(tx: AskProjectQueryTx, projectId: string): Promise<void> {
  const q = askProjectMemberQuery(projectId);
  const rows = await tx.$queryRawUnsafe<{ ok: boolean }[]>(q.text, ...q.values);
  assertAskProjectMember(rows[0]?.ok === true);
}

/** PMO39: the `source:id` keys of these records that belong to the project. */
export async function askProjectRecordKeys(
  tx: AskProjectQueryTx,
  projectId: string,
  records: readonly AskProjectScopedRecord[],
): Promise<Set<string>> {
  if (!records.length) return new Set();
  const q = askProjectScopeQuery(projectId, records.map((r) => r.id));
  const rows = await tx.$queryRawUnsafe<{ k: string }[]>(q.text, ...q.values);
  return new Set(rows.map((r) => r.k));
}
