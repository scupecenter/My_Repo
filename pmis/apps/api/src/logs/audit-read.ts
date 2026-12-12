import { Prisma } from "../generated/prisma/client";

/**
 * The audit read door and catalogue (engine audit 2026-12-12, section 1/3:
 * audit writing is single-source; the leak was the read side). Writing
 * stays exactly as it is — one DB door, domain wrappers, append-only with
 * seal/chain — and reads now have one home too: this module. No module
 * outside `logs/` queries `audit_log` directly; a consumer that needs
 * history asks here, so the payload shape is known in one place and a new
 * module cannot invent its own reading of the trail.
 *
 * The catalogue registers the doors and the payload shape every writer
 * follows: an audit row carries `action`, `entity_type`, `entity_id`,
 * `before` / `after` jsonb snapshots and a `reason`; a state change puts
 * the new state in `after.state`. Domain wrappers (`wf_audit`,
 * `reg_audit`, `doc_audit`, `qc_audit`, `matrix_audit`, `idm_audit`) are
 * adapters over the one writer `log_audit_write`, never parallel writers.
 */
export const AUDIT_CATALOGUE = {
  writeDoor: "log_audit_write",
  domainWrappers: ["wf_audit", "reg_audit", "doc_audit", "qc_audit", "matrix_audit", "idm_audit"],
  readDoors: ["log_audit_read", "log_audit_count", "auditTaskStateHistoryCte"],
  payload: {
    action: "text",
    entity_type: "text",
    entity_id: "text",
    before: "jsonb snapshot or null",
    after: "jsonb snapshot or null; a state change carries after.state",
    reason: "text or null",
  },
} as const;

/** The visit level of a task state, as the time-in-state reports group it. */
export const TASK_STATE_KINDS = {
  open: "entry",
  entry: "entry",
  rejected: "entry",
  in_review: "review",
  in_approval: "approve",
} as const;

export type TaskStateKind = (typeof TASK_STATE_KINDS)[keyof typeof TASK_STATE_KINDS] | "other";

export function taskStateKind(state: string | null | undefined): TaskStateKind {
  if (!state) return "other";
  return (TASK_STATE_KINDS as Record<string, TaskStateKind>)[state] ?? "other";
}

/**
 * The task state-history read door: a CTE named `r` (task_id, id, at,
 * actor_id, kind) over the task's audit rows, for a SQL list of task ids
 * as text. This is the one place outside the log screens that reads the
 * audit trail as history; the workflow history it exposes is the
 * `after.state` sequence the catalogue registers. Callers compose it into
 * their own query (`WITH ${auditTaskStateHistoryCte(ids)}, ...`) and own
 * only the aggregation above it — never the audit reading itself.
 */
export function auditTaskStateHistoryCte(ids: Prisma.Sql): Prisma.Sql {
  const cases = Object.entries(TASK_STATE_KINDS)
    .map(([state, kind]) => `WHEN '${state}' THEN '${kind}'`)
    .join(" ");
  return Prisma.sql`
    r AS (
      SELECT al.entity_id AS task_id, al.id, al.at, al.actor_id,
        CASE al.after->>'state' ${Prisma.raw(cases)} ELSE 'other' END AS kind
      FROM audit_log al WHERE al.entity_type = 'task' AND al.entity_id IN (${ids}) AND (al.after->>'state') IS NOT NULL
    )`;
}
