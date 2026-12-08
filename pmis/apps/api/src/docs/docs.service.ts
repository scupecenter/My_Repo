import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { resolveMentions } from '../common/mentions';
import { escapeHtml, PdfService } from '../pdf/pdf.service';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

export interface DocPageDto {
  id: string; title: string; site_id: string | null; task_id: string | null;
  register_key: string | null; record_id: string | null;
  body: unknown; body_text: string; version: number;
  /** The raw link token: returned once, by the share call that minted it, to the creator or a System Admin; null on every read. Only its sha256 hash is stored. */
  share_token: string | null;
  /** A share link is active (the token itself is not recoverable). */
  share_enabled: boolean;
  /** True when the caller may mint or revoke the share link (doc creator or System Admin). */
  can_share: boolean;
  created_by: string | null; created_at: string; updated_at: string;
}

export interface DocCommentDto {
  id: string; doc_id: string; anchor_text: string; anchor_start: number; anchor_end: number;
  body: string; author_id: string | null; mentions: string[]; resolved: boolean;
  resolved_at: string | null; resolved_by: string | null; created_at: string;
}

export interface DocListItem {
  id: string; title: string; site_id: string | null; task_id: string | null;
  register_key: string | null; record_id: string | null;
  version: number; comments: number; editors: number; updated_at: string;
}

const blockSchema = z.union([
  z.object({ type: z.enum(['h1', 'h2', 'p', 'quote']), text: z.string().max(5000) }).strict(),
  z.object({ type: z.enum(['ul', 'ol']), items: z.array(z.string().max(5000)).max(100) }).strict(),
  z.object({ type: z.literal('check'), items: z.array(z.string().max(5000)).max(100), done: z.array(z.boolean()).max(100) }).strict(),
]);

const saveSchema = z.object({
  title: z.string().trim().min(1).max(120),
  site_id: uuidSchema.nullable().optional(),
  task_id: uuidSchema.nullable().optional(),
  register_key: z.string().regex(/^[a-z][a-z0-9_-]{0,80}$/).nullable().optional(),
  record_id: uuidSchema.nullable().optional(),
  body: z.array(blockSchema).max(200),
}).strict();

const commentSchema = z.object({
  anchor_text: z.string().trim().min(1).max(500),
  anchor_start: z.number().int().min(0).optional(),
  anchor_end: z.number().int().min(0).optional(),
  body: z.string().trim().min(1).max(2000),
  mention_user_ids: z.array(uuidSchema).max(20).optional(),
}).strict();

const resolvedSchema = z.object({ resolved: z.boolean() }).strict();
const shareSchema = z.object({ enabled: z.boolean() }).strict();
const textToTaskSchema = z.object({
  task_id: uuidSchema.nullable().optional(),
  text: z.string().trim().min(1).max(2000),
}).strict();

function blocksText(body: z.infer<typeof blockSchema>[]): string {
  return body.map((b) => ('items' in b ? b.items.join('\n') : b.text)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

interface PageRow {
  id: string; title: string; site_id: string | null; task_id: string | null; register_key: string | null; record_id: string | null;
  body: unknown; body_text: string; version: number; share_enabled: boolean; created_by: string | null; created_at: Date | string; updated_at: Date | string;
}

const PAGE_COLS = Prisma.sql`id, title, site_id, task_id, register_key, record_id, body, body_text, version, (share_token_hash IS NOT NULL) AS share_enabled, created_by, created_at, updated_at`;

interface CommentRow {
  id: string; doc_id: string; anchor_text: string; anchor_start: number; anchor_end: number; body: string;
  author_id: string | null; mentions: string[]; resolved: boolean; resolved_at: Date | null; resolved_by: string | null; created_at: Date;
}

/** Render the stored blocks as the PDF body (the same shape the read-only view shows). */
export function docBlocksHtml(body: unknown): string {
  const blocks = (Array.isArray(body) ? body : []) as { type?: string; text?: string; items?: string[]; done?: boolean[] }[];
  return blocks.map((b) => {
    if (b.type === 'h1') return `<h1>${escapeHtml(b.text)}</h1>`;
    if (b.type === 'h2') return `<h2>${escapeHtml(b.text)}</h2>`;
    if (b.type === 'quote') return `<blockquote>${escapeHtml(b.text)}</blockquote>`;
    if (b.type === 'ul') return `<ul>${(b.items ?? []).map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul>`;
    if (b.type === 'ol') return `<ol>${(b.items ?? []).map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>`;
    if (b.type === 'check') return `<ul>${(b.items ?? []).map((s, i) => `<li>${b.done?.[i] ? '☑' : '☐'} ${escapeHtml(s)}</li>`).join('')}</ul>`;
    return `<p>${escapeHtml(b.text)}</p>`;
  }).join('\n');
}

/**
 * Collaborative rich docs (FT-09, contract 0.15.4258, migration 4258): editable pages linked to a site, a task or a register
 * record, with presence, inline comments with @mentions, text converted into a task checklist item, a shareable link, and PDF
 * export. Co-editing is presence + optimistic versions (no OT/CRDT): the editor shows who else is on the page, and a save on a
 * stale version is refused with 412. Reading needs the Library view, or the doc's own share token. Minting or revoking the
 * share link is the doc creator or a System Admin only (the link bypasses the Library view, so a mere viewer must never
 * create one); the token is shown only to them, and mint/revoke are audited (doc_share_created / doc_share_revoked).
 */
@Injectable()
export class DocsService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly pdfSvc: PdfService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** The share token is a bearer credential: it is never read back, only handed over once by the share call that minted it. */
  private static pageDto(r: PageRow, canShare: boolean, token: string | null = null): DocPageDto {
    return {
      id: r.id, title: r.title, site_id: r.site_id, task_id: r.task_id, register_key: r.register_key, record_id: r.record_id,
      body: r.body, body_text: r.body_text, version: r.version, share_token: canShare ? token : null, share_enabled: r.share_enabled,
      can_share: canShare,
      created_by: r.created_by, created_at: new Date(r.created_at).toISOString(), updated_at: new Date(r.updated_at).toISOString(),
    };
  }

  /** May mint or revoke this doc's share link: its creator, or a System Admin. */
  private async canManageShare(auth: AuthContext, row: PageRow): Promise<boolean> {
    return row.created_by === auth.user.id || (await this.access.isSystemAdmin());
  }

  private static commentDto(r: CommentRow): DocCommentDto {
    const at = (v: Date | string | null): string | null => (v === null || v === undefined ? null : new Date(v).toISOString());
    return {
      id: r.id, doc_id: r.doc_id, anchor_text: r.anchor_text, anchor_start: r.anchor_start, anchor_end: r.anchor_end,
      body: r.body, author_id: r.author_id, mentions: r.mentions ?? [], resolved: r.resolved,
      resolved_at: at(r.resolved_at), resolved_by: r.resolved_by, created_at: at(r.created_at) as string,
    };
  }

  /** A doc the caller may read: the Library view, or the doc's own share token (any signed-in account). */
  private async canRead(auth: AuthContext, id: string, share: string | undefined): Promise<PageRow> {
    if (share) {
      const shared = await this.run<PageRow | null>(Prisma.sql`SELECT public.doc_page_shared(${id}::uuid, ${share}::text) AS r`);
      if (shared) return shared;
    }
    await this.access.requireModuleView(auth, 'library');
    const rows = await this.db.tx.$queryRaw<PageRow[]>(Prisma.sql`SELECT ${PAGE_COLS} FROM public.doc_pages WHERE id = ${id}::uuid`);
    const row = rows[0];
    if (!row) throw problems.notFound('The doc does not exist.');
    return row;
  }

  async list(auth: AuthContext): Promise<{ items: DocListItem[] }> {
    await this.access.requireModuleView(auth, 'library');
    const rows = await this.db.tx.$queryRaw<(DocListItem & { updated: Date })[]>`
      SELECT d.id::text AS id, d.title, d.site_id::text AS site_id, d.task_id::text AS task_id, d.register_key, d.record_id::text AS record_id,
        d.version, (SELECT count(*)::int FROM public.doc_comments c WHERE c.doc_id = d.id AND NOT c.resolved) AS comments,
        (SELECT count(*)::int FROM public.doc_editors e WHERE e.doc_id = d.id AND e.heartbeat_at > now() - interval '2 minutes') AS editors,
        d.updated_at AS updated FROM public.doc_pages d ORDER BY d.updated_at DESC`;
    return { items: rows.map((r) => ({ id: r.id, title: r.title, site_id: r.site_id, task_id: r.task_id, register_key: r.register_key, record_id: r.record_id, version: r.version, comments: r.comments, editors: r.editors, updated_at: r.updated.toISOString() })) };
  }

  async get(auth: AuthContext, rawId: string, share: string | undefined): Promise<{ page: DocPageDto; comments: DocCommentDto[]; editors: { id: string; display_name: string; employee_id: string | null; since: string }[] }> {
    const id = parse(uuidSchema, rawId);
    const row = await this.canRead(auth, id, share);
    const comments = await this.db.tx.$queryRaw<CommentRow[]>`SELECT * FROM public.doc_comments WHERE doc_id = ${id}::uuid ORDER BY created_at, id`;
    const editors = await this.run<{ id: string; display_name: string; employee_id: string | null; since: string }[]>(Prisma.sql`SELECT public.doc_presence_list(${id}::uuid) AS r`);
    return { page: DocsService.pageDto(row, await this.canManageShare(auth, row)), comments: comments.map(DocsService.commentDto), editors };
  }

  async save(auth: AuthContext, rawId: string | null, raw: unknown, version: number | null): Promise<DocPageDto> {
    await this.access.requireModuleView(auth, 'library');
    const b = parse(saveSchema, raw);
    const text = blocksText(b.body);
    const id = rawId === null ? null : parse(uuidSchema, rawId);
    const saved = await this.run<{ id: string }>(Prisma.sql`SELECT public.doc_page_save(${id}::uuid, ${b.title}::text, ${b.site_id ?? null}::uuid,
      ${b.task_id ?? null}::uuid, ${b.register_key ?? null}::text, ${b.record_id ?? null}::uuid,
      ${JSON.stringify(b.body)}::jsonb, ${text}::text, ${version}::integer) AS r`);
    return (await this.get(auth, saved.id, undefined)).page;
  }

  async addComment(auth: AuthContext, rawId: string, raw: unknown): Promise<DocCommentDto> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    const b = parse(commentSchema, raw);
    const mentions = await resolveMentions(this.db.tx, b.body, b.mention_user_ids);
    const saved = await this.run<CommentRow>(Prisma.sql`SELECT public.doc_comment_add(${id}::uuid, ${b.anchor_text}::text,
      ${b.anchor_start ?? 0}::integer, ${b.anchor_end ?? 0}::integer, ${b.body}::text, ${mentions}::uuid[]) AS r`);
    return DocsService.commentDto(saved as unknown as CommentRow);
  }

  async resolveComment(auth: AuthContext, rawId: string, rawComment: string, raw: unknown): Promise<DocCommentDto> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    const cid = parse(uuidSchema, rawComment);
    const b = parse(resolvedSchema, raw);
    const owned = await this.db.tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM public.doc_comments WHERE id = ${cid}::uuid AND doc_id = ${id}::uuid`;
    if (Number(owned[0]?.n ?? 0) === 0) throw problems.notFound('The comment does not exist on this doc.');
    const saved = await this.run<CommentRow>(Prisma.sql`SELECT public.doc_comment_resolve(${cid}::uuid, ${b.resolved}::boolean) AS r`);
    return DocsService.commentDto(saved as unknown as CommentRow);
  }

  async textToTask(auth: AuthContext, rawId: string, raw: unknown): Promise<{ checklist_item_id: string; task_id: string; label: string }> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    const b = parse(textToTaskSchema, raw);
    return this.run(Prisma.sql`SELECT public.doc_text_to_task(${id}::uuid, ${b.task_id ?? null}::uuid, ${b.text}::text) AS r`);
  }

  async share(auth: AuthContext, rawId: string, raw: unknown): Promise<DocPageDto> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    const b = parse(shareSchema, raw);
    const rows = await this.db.tx.$queryRaw<PageRow[]>(Prisma.sql`SELECT ${PAGE_COLS} FROM public.doc_pages WHERE id = ${id}::uuid`);
    if (!rows[0]) throw problems.notFound('The doc does not exist.');
    if (!(await this.canManageShare(auth, rows[0]))) {
      throw problems.forbidden('action_forbidden', 'Only the doc creator or a System Admin mints or revokes a share link.');
    }
    const saved = await this.run<{ id: string; share_token: string | null }>(Prisma.sql`SELECT public.doc_share(${id}::uuid, ${b.enabled}::boolean) AS r`);
    const page = (await this.get(auth, saved.id, undefined)).page;
    return { ...page, share_token: saved.share_token };
  }

  async presencePing(auth: AuthContext, rawId: string): Promise<void> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    await this.db.tx.$executeRaw`SELECT public.doc_presence_ping(${id}::uuid)`;
  }

  async exportPdf(auth: AuthContext, rawId: string, share: string | undefined): Promise<{ buffer: Buffer; filename: string }> {
    const id = parse(uuidSchema, rawId);
    const row = await this.canRead(auth, id, share);
    const html = `<h1>${escapeHtml(row.title)}</h1>` + docBlocksHtml(row.body);
    const buffer = await this.pdfSvc.renderHtml(html, { title: row.title });
    const filename = `${row.title.replace(/[^A-Za-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'doc'}.pdf`;
    return { buffer, filename };
  }
}
