import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { decodeTypedCursor, encodeCursor, parseLimit } from '../common/cursor';
import { TS_TEXT, oneParam } from '../common/query';
import type { Tx } from '../db/db.service';

/**
 * ENG-27: the one shared comment engine of the API. A task and a register record keep their routes; the body of the body schema, the list query, the single write door
 * (comment_post, migration 3121) and the read of the written row live here once. Migration 3120 holds the switch ui.features.comment_engine (default off): off, the database
 * runs the two legacy doors exactly as before; on, it runs one shared body.
 */
export const commentSchema = z
  .object({
    body: z.string().trim().min(1).max(4000),
    mention_user_ids: z.array(z.guid()).max(20).optional(),
    /** N-062 (0833): the top level comment this one answers, and the field it is about */
    parent_id: z.guid().optional(),
    cell_key: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export type CommentBody = z.infer<typeof commentSchema>;

export interface CommentRow {
  id: string;
  author_id: string;
  body: string;
  is_rejection_note: boolean;
  created_at: Date;
  resolved_at: Date | null;
  resolved_by: string | null;
  parent_id: string | null;
  cell_key: string | null;
}

/** Where a thread lives: a task, or a register record (the thread follows the stable entity id of the record, not one version). */
export type CommentTarget = { kind: 'task'; id: string } | { kind: 'register_record'; id: string; key: string };

const COLS = Prisma.raw('c.id::text AS id, c.author_id::text AS author_id, c.body, c.is_rejection_note, c.created_at, c.resolved_at, c.resolved_by::text, c.parent_id::text, c.cell_key');

/** One page of a thread, oldest first, keyset-paged on (created_at, id). A register-record read stays inside the caller's regions (null = every region). */
export async function listCommentRows(tx: Tx, target: CommentTarget, q: Record<string, unknown>, regions: number[] | null): Promise<{ page: CommentRow[]; limit: number; next_cursor: string | null }> {
  const limit = parseLimit(oneParam(q, 'limit'));
  const cursor = decodeTypedCursor(oneParam(q, 'cursor'), ['ts', 'uuid']);
  const after = cursor ? Prisma.sql`AND (c.created_at, c.id) > (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)` : Prisma.empty;
  const scope =
    target.kind === 'task'
      ? Prisma.sql`FROM comments c WHERE c.task_id = ${target.id}::uuid`
      : Prisma.sql`FROM comments c JOIN register_records r ON r.id = ${target.id}::uuid ${regions === null ? Prisma.empty : Prisma.sql`AND r.region_id = ANY(${regions}::int[])`} WHERE c.entity_type = 'register_record' AND c.entity_id = r.entity_id`;
  const rows = await tx.$queryRaw<(CommentRow & { ts: string })[]>(Prisma.sql`
    SELECT ${COLS}, ${Prisma.raw(TS_TEXT('c.created_at'))} AS ts
    ${scope} ${after} ORDER BY c.created_at, c.id LIMIT ${limit + 1}`);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1] as (CommentRow & { ts: string }) | undefined;
  return { page, limit, next_cursor: rows.length > limit && last ? encodeCursor([last.ts, last.id]) : null };
}

/** The one write door as SQL (the id comes back as column r, the shape RegistersService.call reads). The caller checks that the target is visible first. */
export function commentPostSql(target: CommentTarget, body: CommentBody, mentions: string[]): Prisma.Sql {
  const key = target.kind === 'register_record' ? target.key : null;
  return Prisma.sql`SELECT comment_post(${target.kind}::text, ${target.id}::uuid, ${key}::text, ${body.body}::text, ${mentions}::uuid[], ${body.parent_id ?? null}::uuid, ${body.cell_key ?? null}::text)::text AS r`;
}

/** Writes through the one door and returns the new comment id. The caller maps database errors (mapDbError). */
export async function postComment(tx: Tx, target: CommentTarget, body: CommentBody, mentions: string[]): Promise<string> {
  const rows = await tx.$queryRaw<{ r: string }[]>(commentPostSql(target, body, mentions));
  return rows[0]?.r ?? '';
}

export async function commentRowById(tx: Tx, id: string): Promise<CommentRow[]> {
  return tx.$queryRaw<CommentRow[]>(Prisma.sql`SELECT ${COLS} FROM comments c WHERE c.id = ${id}::uuid`);
}
