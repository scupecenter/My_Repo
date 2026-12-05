import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AuthContext } from "../auth/auth.types";
import { DbService } from "../db/db.service";
import { ImportService } from "./import.service";

export type UndoStep = "none" | "discard_staged" | "withdraw" | "restore" | "retire" | "skip_changed";
type PlanRow = { row_no: number; sheet: string; row_key: string | null; action: string; plan: UndoStep; reason: string };
type SrcRow = {
  row_no: number; sheet: string; row_key: string | null; action: string; eff_decision: string; record_state: string | null;
  register_record_id: string | null; task_instance_id: string | null; site_draft_id: string | null; task_submitted_at: Date | null; has_old: boolean; changed: boolean;
};

const PLAN_LIMIT = 500;

/** What undoing one row would do. Pure, so the rule is testable without a database. */
export function planStep(r: Pick<SrcRow, "action" | "eff_decision" | "record_state" | "register_record_id" | "task_instance_id" | "site_draft_id" | "task_submitted_at" | "has_old" | "changed">): { plan: UndoStep; reason: string } {
  if (r.action === "error" || r.action === "unchanged") return { plan: "none", reason: "The row never entered the flow." };
  if (r.eff_decision === "rejected" || r.record_state === "voided") return { plan: "none", reason: "The row was rejected or voided already." };
  const entered = r.register_record_id !== null || r.task_instance_id !== null || r.site_draft_id !== null || r.task_submitted_at !== null;
  if (!entered) return { plan: "discard_staged", reason: "Staged only: discarding the batch removes it." };
  if (r.eff_decision !== "approved" && r.eff_decision !== "saved") return { plan: "withdraw", reason: "In review: withdrawn through the existing flow." };
  if (r.changed) return { plan: "skip_changed", reason: "Changed after the import: left as it is and listed." };
  if (r.action === "update") return r.has_old ? { plan: "restore", reason: "A reviewed change restores the values from before." } : { plan: "skip_changed", reason: "No before values were kept." };
  return { plan: "retire", reason: "A reviewed change retires the record the import created." };
}

/**
 * DI-14 step 1 (contract 0.15.926, no migration): what undoing a batch would do, row by row, without changing anything. The batch is import_batches.id, read
 * through ImportService.getBatch (same module right and visibility as GET /import-batches/{id}); rows come from v_import_rows (security invoker). The undo
 * itself runs through the existing flows later (withdraw, reviewed restore, reviewed retire); this read adds no right.
 */
@Injectable()
export class ImportUndoService {
  constructor(
    private readonly db: DbService,
    private readonly imports: ImportService,
  ) {}

  async plan(auth: AuthContext, id: string) {
    const b = (await this.imports.getBatch(auth, id)) as { id: string; status: string };
    const rows = await this.db.tx.$queryRaw<SrcRow[]>(Prisma.sql`
      SELECT r.row_no, r.sheet, r.row_key, r.action, r.eff_decision, r.record_state, r.register_record_id::text AS register_record_id,
             r.task_instance_id::text AS task_instance_id, r.site_draft_id::text AS site_draft_id, r.task_submitted_at,
             (r.diff IS NOT NULL AND r.diff <> '{}'::jsonb) AS has_old,
             CASE WHEN r.register_record_id IS NOT NULL THEN EXISTS (SELECT 1 FROM register_records c WHERE c.entity_id = (SELECT x.entity_id FROM register_records x WHERE x.id = r.register_record_id)
                                                                      AND app_region_read(c.is_global, c.region_id)
                                                                      AND c.version_no > (SELECT x.version_no FROM register_records x WHERE x.id = r.register_record_id))
                  WHEN r.task_instance_id IS NOT NULL AND r.decided_at IS NOT NULL THEN EXISTS (SELECT 1 FROM audit_log a WHERE a.entity_id = r.task_instance_id::text AND a.at > r.decided_at)
                  ELSE false END AS changed
      FROM v_import_rows r WHERE r.batch_id = ${id}::uuid ORDER BY r.ord, r.row_no, r.id LIMIT ${PLAN_LIMIT + 1}`);
    const page = rows.slice(0, PLAN_LIMIT);
    const counts: Record<UndoStep, number> = { none: 0, discard_staged: 0, withdraw: 0, restore: 0, retire: 0, skip_changed: 0 };
    const items: PlanRow[] = page.map((r) => {
      const p = planStep(r);
      counts[p.plan] += 1;
      return { row_no: r.row_no, sheet: r.sheet, row_key: r.row_key, action: r.action, plan: p.plan, reason: p.reason };
    });
    const acts = counts.discard_staged + counts.withdraw + counts.restore + counts.retire;
    return { batch_id: b.id, status: b.status, can_undo: acts > 0 && b.status !== "undone" && b.status !== "discarded", counts, items, truncated: rows.length > PLAN_LIMIT };
  }
}
