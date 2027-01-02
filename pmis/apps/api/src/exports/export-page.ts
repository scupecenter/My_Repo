import { Prisma } from '../generated/prisma/client';
import { decodeCursor, encodeCursor, parseLimit } from '../common/cursor';

/**
 * The one export-job list page (jscpd wave 3): limit/cursor parsing,
 * the (created_at, id) cursor clause and the page envelope, exactly
 * as the door list and the Master list each did inline. Each list
 * keeps its own WHERE scope and DTO.
 */
export function exportPageQuery(q: Record<string, unknown>): { limit: number; cursor: unknown[] | null } {
  return {
    limit: parseLimit(typeof q.limit === 'string' ? q.limit : undefined),
    cursor: decodeCursor(typeof q.cursor === 'string' ? q.cursor : undefined, 2),
  };
}

export function exportCursorClause(cursor: unknown[] | null): Prisma.Sql {
  return cursor
    ? Prisma.sql`AND (created_at, id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)`
    : Prisma.empty;
}

export function exportPage<R extends { created_at: Date; id: string }, D>(
  rows: R[],
  limit: number,
  toDto: (row: R) => D,
  total: number,
): { items: D[]; page: { limit: number; total: number; next_cursor: string | null } } {
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toDto),
    // total is the full matching count: a page never hides how many
    // records exist beyond it, and next_cursor reaches every one.
    page: { limit, total, next_cursor: rows.length > limit && last ? encodeCursor([last.created_at.toISOString(), last.id]) : null },
  };
}
