import { Prisma } from '../generated/prisma/client';
import type { DbService } from '../db/db.service';

/** One row of a matrix cell's configured assignees (user, role or group) with its display label. */
export interface CellAssigneeRow {
  cell_id: string; kind: string; ref_id: string; label: string; employee_id: string | null; status: string | null; deleted: boolean | null;
}

/**
 * The one read of "who is assigned to these matrix cells" for display (ENG-22). Task views, register rows and snags all list a cell's assignees; they use this
 * single query instead of three copies. It shows the configuration only; who may act is decided by the holder engine (migration 2970). Same rows, same order as the copies it replaced.
 */
export async function cellAssignees(db: Pick<DbService, 'tx'>, cells: string[]): Promise<CellAssigneeRow[]> {
  if (cells.length === 0) return [];
  return db.tx.$queryRaw<CellAssigneeRow[]>(Prisma.sql`
    SELECT a.cell_id::text AS cell_id, a.kind::text AS kind, a.ref_id::text AS ref_id,
      coalesce(u.display_name, ro.name_en, g.name, '') AS label, u.employee_id, u.status::text AS status, (u.deleted_at IS NOT NULL) AS deleted
    FROM matrix_cell_assignees a
    LEFT JOIN users u ON a.kind = 'user' AND u.id = a.ref_id
    LEFT JOIN roles ro ON a.kind = 'role' AND ro.id = a.ref_id
    LEFT JOIN groups g ON a.kind = 'group' AND g.id = a.ref_id
    WHERE a.cell_id = ANY(${cells}::uuid[]) ORDER BY label, a.ref_id`);
}

