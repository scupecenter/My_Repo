import { Prisma } from '../generated/prisma/client';
import { decodeCursor, encodeCursor, parseLimit } from '../common/cursor';
import { oneParam } from '../common/query';
import type { TaskViewService, UserRefDto } from '../documents/task-view.service';

export interface HistoryRow {
  id: string; level: number; action: string; acted_by: string | null; on_behalf_of?: string | null;
  note: string | null; before_state: string | null; after_state: string | null;
  self_approval: boolean; admin_override?: boolean; stepup_verified: boolean;
  batch_row_id: string | null; previous_path: boolean; created_at: Date; ts: string;
}

/**
 * The one workflow-history page (jscpd wave 3): limit/cursor parsing,
 * the after-cursor clause, actor refs and the item shape, exactly as
 * the register-record and task histories each did inline. Each keeps
 * its own steps table and visibility gate; the task history also
 * carries admin_override and on_behalf_of.
 */
export function historyPageQuery(q: Record<string, unknown>): { limit: number; after: Prisma.Sql } {
  const limit = parseLimit(oneParam(q, 'limit'));
  const cursor = decodeCursor(oneParam(q, 'cursor'), 2);
  const after = cursor ? Prisma.sql`AND (w.created_at, w.id) > (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)` : Prisma.empty;
  return { limit, after };
}

export async function historyPage(
  view: TaskViewService,
  rows: HistoryRow[],
  limit: number,
  withOnBehalf: boolean,
): Promise<{ items: unknown[]; page: { limit: number; next_cursor: string | null } }> {
  const page = rows.slice(0, limit);
  const refs: Map<string, UserRefDto> = await view.userRefs([
    ...new Set(page.flatMap((r) => (withOnBehalf ? [r.acted_by, r.on_behalf_of] : [r.acted_by])).filter((x): x is string => !!x)),
  ]);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => {
      const item: Record<string, unknown> = {
        id: r.id,
        level: r.level,
        action: r.action,
        note: r.note,
        self_approval: r.self_approval,
        ...(withOnBehalf ? { admin_override: r.admin_override } : {}),
        stepup_verified: r.stepup_verified,
        batch_row_id: r.batch_row_id,
        previous_path: r.previous_path,
        created_at: r.created_at,
      };
      if (r.acted_by && refs.get(r.acted_by)) item.acted_by = refs.get(r.acted_by);
      if (withOnBehalf && r.on_behalf_of && refs.get(r.on_behalf_of)) {
        item.on_behalf_of = refs.get(r.on_behalf_of);
        item.on_behalf_kind = 'assignee'; // 0140: only "lead on behalf of the assignee" (B12b) writes on_behalf_of on a step
      }
      if (r.before_state) item.before_state = r.before_state;
      if (r.after_state) item.after_state = r.after_state;
      return item;
    }),
    page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.ts, last.id]) : null },
  };
}
