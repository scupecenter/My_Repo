import { Prisma } from '../generated/prisma/client';
import type { Tx } from '../db/db.service';
import { mapDbError } from './db-errors';

/**
 * X3: the people a comment names: the ids sent by the client plus `@1234` employee-ID tokens in the text. Unknown or inactive IDs are dropped
 * silently, so the answer never says whether a person exists. The database then keeps only those who can read the record.
 */
export async function resolveMentions(tx: Tx, body: string, ids: string[] | undefined): Promise<string[]> {
  const codes = [...new Set([...body.matchAll(/(?:^|[\s(])@(\d{4})\b/g)].map((m) => m[1] as string))].slice(0, 20);
  const out = new Set(ids ?? []);
  if (codes.length > 0) {
    const rows = await tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT id::text AS id FROM users WHERE employee_id = ANY(${codes}::text[]) AND status = 'active' AND deleted_at IS NULL AND NOT is_break_glass`);
    for (const r of rows) out.add(r.id);
  }
  return [...out].slice(0, 20);
}

/** LNK-2 (migration 3954): a record named in a comment. */
export type RecordRefKind = 'site' | 'task' | 'document' | 'snag' | 'issue' | 'risk' | 'record';
export interface RecordRef { kind: RecordRefKind; id: string }
export const RECORD_REF_KINDS: readonly RecordRefKind[] = ['site', 'task', 'document', 'snag', 'issue', 'risk', 'record'];

/**
 * The records a comment names: the `mention_refs` the client sent, plus `#site:CODE` tokens in the text (a site code, like the `@1234` employee token).
 * An unknown code is dropped silently. The database keeps only the targets the author can read. While the setting is off, the tokens are plain text and
 * only explicit `mention_refs` are refused (422), so an ordinary comment never fails because of a `#site:` in its text.
 */
export async function saveRecordRefs(tx: Tx, commentId: string, body: string, explicit: RecordRef[] | undefined): Promise<void> {
  const refs: RecordRef[] = [...(explicit ?? [])];
  const codes = [...new Set([...body.matchAll(/(?:^|[\s(])#site:([A-Za-z0-9_-]{2,40})\b/g)].map((m) => m[1] as string))].slice(0, 20);
  if (codes.length > 0 && (explicit ?? []).length === 0) {
    const on = await tx.$queryRaw<{ on: boolean }[]>(Prisma.sql`SELECT comment_refs_on() AS on`);
    if (on[0]?.on !== true) return;
  }
  if (codes.length > 0) {
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text AS id FROM sites WHERE site_code = ANY(${codes}::text[])`);
    for (const r of rows) refs.push({ kind: 'site', id: r.id });
  }
  if (refs.length === 0) return;
  const unique = [...new Map(refs.map((r) => [`${r.kind}:${r.id}`, r])).values()].slice(0, 20);
  try {
    await tx.$queryRaw(Prisma.sql`SELECT comment_refs_save(${commentId}::uuid, ${JSON.stringify(unique)}::jsonb) AS n`);
  } catch (e) {
    const p = mapDbError(e);
    if (p) throw p;
    throw e;
  }
}

export interface RecordRefDto { kind: RecordRefKind; id: string; label: string; site_id: string | null }

/** The references of some comments that the caller can still read. */
export async function readRecordRefs(tx: Tx, ids: string[]): Promise<Map<string, RecordRefDto[]>> {
  const out = new Map<string, RecordRefDto[]>();
  if (ids.length === 0) return out;
  const rows = await tx.$queryRaw<{ comment_id: string; kind: RecordRefKind; entity_id: string; label: string; site_id: string | null }[]>(
    Prisma.sql`SELECT comment_id::text AS comment_id, kind, entity_id::text AS entity_id, label, site_id::text AS site_id FROM comment_refs_read(${ids}::uuid[])`);
  for (const r of rows) {
    const list = out.get(r.comment_id) ?? [];
    list.push({ kind: r.kind, id: r.entity_id, label: r.label, site_id: r.site_id });
    out.set(r.comment_id, list);
  }
  return out;
}
