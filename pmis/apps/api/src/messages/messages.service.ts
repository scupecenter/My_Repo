import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { decodeCursor, encodeCursor, parseLimit } from '../common/cursor';
import { problems } from '../common/problem';
import { boolParam, oneParam, Query, TS_TEXT } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { regionAllows, type Regions } from '../relations/entity-related.rules';
import type { UserRef } from '../users/users.repo';

const startSchema = z.object({
  to_user_id: z.guid(),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
  // 0.15.4333: the record the thread is about (optional); the starter must be able to see it.
  related: z.object({ kind: z.enum(['site', 'task', 'record']), id: z.guid() }).strict().optional(),
}).strict();
const replySchema = z.object({ body: z.string().trim().min(1).max(5000) }).strict();

export interface MessageContactsDto { manager: UserRef | null; reports: UserRef[]; can_message_anyone: boolean }
export interface MessageItemDto { id: string; author: UserRef; body: string; created_at: Date }
/** 0.15.4333: the record the thread is about, with its label and link; null for a participant who may not see that record. */
export interface MessageThreadRelatedDto { kind: 'site' | 'task' | 'record'; id: string; label: string; href: string }
export interface MessageThreadDto {
  id: string;
  subject: string;
  participants: UserRef[];
  original: MessageItemDto;
  replies: MessageItemDto[];
  last_read_at: Date | null;
  related: MessageThreadRelatedDto | null;
}
export interface MessageThreadSummaryDto {
  id: string;
  subject: string;
  other: UserRef;
  started_by_me: boolean;
  last_message_at: Date;
  last_message_preview: string;
  last_author: UserRef;
  reply_count: number;
  unread: boolean;
  related: MessageThreadRelatedDto | null;
}

const ref = (id: string, name: string, emp: string | null): UserRef => ({ id, display_name: name, employee_id: emp });

interface SummaryRow {
  id: string;
  subject: string;
  started_by_me: boolean;
  last_message_at: Date;
  cursor_ts: string;
  reply_count: bigint;
  unread: boolean;
  other_id: string;
  other_name: string;
  other_emp: string | null;
  last_body: string;
  author_id: string;
  author_name: string;
  author_emp: string | null;
  related_kind: string | null;
  related_id: string | null;
}

@Injectable()
export class MessagesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async contacts(auth: AuthContext): Promise<MessageContactsDto> {
    const mgr = await this.db.tx.$queryRaw<{ id: string; display_name: string; emp: string | null }[]>`
      SELECT m.id::text AS id, m.display_name, trim(m.employee_id) AS emp FROM users u JOIN users m ON m.id = u.manager_id
      WHERE u.id = ${auth.user.id}::uuid AND m.status = 'active'`;
    const reports = await this.db.tx.$queryRaw<{ id: string; display_name: string; emp: string | null }[]>`
      SELECT r.id::text AS id, r.display_name, trim(r.employee_id) AS emp FROM users r
      WHERE r.manager_id = ${auth.user.id}::uuid AND r.status = 'active' ORDER BY r.display_name, r.id::text`;
    const m = mgr[0];
    return {
      manager: m ? ref(m.id, m.display_name, m.emp) : null,
      reports: reports.map((r) => ref(r.id, r.display_name, r.emp)),
      can_message_anyone: auth.state.isAdmin,
    };
  }

  async list(auth: AuthContext, q: Query): Promise<{ items: MessageThreadSummaryDto[]; page: { limit: number; next_cursor: string | null }; unread_total: number }> {
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeCursor(oneParam(q, 'cursor'), 2);
    const unreadOnly = boolParam(q, 'unread') === true;
    const me = auth.user.id;
    const unreadSql = Prisma.sql`EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.author_id <> ${me}::uuid
      AND (p.last_read_at IS NULL OR m.created_at > p.last_read_at))`;
    if (cursor && !uuidSchema.safeParse(cursor[1]).success) throw problems.badRequest('The cursor is not valid.');
    const page = cursor
      ? Prisma.sql`AND (t.last_message_at, t.id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)`
      : Prisma.empty;
    const rows = await this.db.tx.$queryRaw<SummaryRow[]>(Prisma.sql`
      SELECT t.id::text AS id, t.subject, (t.created_by = ${me}::uuid) AS started_by_me, t.last_message_at,
             ${Prisma.raw(TS_TEXT('t.last_message_at'))} AS cursor_ts,
             (SELECT count(*) FROM messages m WHERE m.thread_id = t.id AND NOT m.is_original) AS reply_count,
             ${unreadSql} AS unread,
             o.id::text AS other_id, o.display_name AS other_name, trim(o.employee_id) AS other_emp,
             lm.body AS last_body, la.id::text AS author_id, la.display_name AS author_name, trim(la.employee_id) AS author_emp,
             t.related_kind, t.related_id::text AS related_id
      FROM message_threads t
      JOIN message_participants p ON p.thread_id = t.id AND p.user_id = ${me}::uuid
      JOIN message_participants po ON po.thread_id = t.id AND po.user_id <> ${me}::uuid
      JOIN users o ON o.id = po.user_id
      JOIN LATERAL (SELECT m.body, m.author_id FROM messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) lm ON true
      JOIN users la ON la.id = lm.author_id
      WHERE ${unreadOnly ? unreadSql : Prisma.sql`true`} ${page}
      ORDER BY t.last_message_at DESC, t.id DESC LIMIT ${limit + 1}`);
    const total = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM message_threads t JOIN message_participants p ON p.thread_id = t.id AND p.user_id = ${me}::uuid
      WHERE ${unreadSql}`);
    const related = await this.resolveRelated(rows.slice(0, limit).map((r) => ({ kind: r.related_kind, id: r.related_id })));
    const items = rows.slice(0, limit).map((r): MessageThreadSummaryDto => ({
      id: r.id,
      subject: r.subject,
      other: ref(r.other_id, r.other_name, r.other_emp),
      started_by_me: r.started_by_me,
      last_message_at: r.last_message_at,
      last_message_preview: r.last_body.length > 140 ? r.last_body.slice(0, 139) + '…' : r.last_body,
      last_author: ref(r.author_id, r.author_name, r.author_emp),
      reply_count: Number(r.reply_count),
      unread: r.unread,
      related: r.related_kind && r.related_id ? (related.get(`${r.related_kind}:${r.related_id}`) ?? null) : null,
    }));
    const last = rows[limit - 1];
    return {
      items,
      page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.cursor_ts, last.id]) : null },
      unread_total: Number(total[0]?.n ?? 0),
    };
  }

  /** The thread as the caller may see it (row-level security): null for a stranger or an unknown id. */
  async thread(auth: AuthContext, id: string): Promise<MessageThreadDto | null> {
    if (!uuidSchema.safeParse(id).success) return null;
    const t = await this.db.tx.$queryRaw<{ id: string; subject: string; last_read_at: Date | null; related_kind: string | null; related_id: string | null }[]>`
      SELECT t.id::text AS id, t.subject, p.last_read_at, t.related_kind, t.related_id::text AS related_id FROM message_threads t
      JOIN message_participants p ON p.thread_id = t.id AND p.user_id = ${auth.user.id}::uuid WHERE t.id = ${id}::uuid`;
    const head = t[0];
    if (!head) return null;
    const related = await this.resolveRelated([{ kind: head.related_kind, id: head.related_id }]);
    const people = await this.db.tx.$queryRaw<{ id: string; display_name: string; emp: string | null }[]>`
      SELECT u.id::text AS id, u.display_name, trim(u.employee_id) AS emp FROM message_participants p JOIN users u ON u.id = p.user_id
      WHERE p.thread_id = ${id}::uuid ORDER BY (u.id = ${auth.user.id}::uuid) DESC, u.display_name`;
    const msgs = await this.db.tx.$queryRaw<{ id: string; body: string; created_at: Date; is_original: boolean; aid: string; aname: string; aemp: string | null }[]>`
      SELECT m.id::text AS id, m.body, m.created_at, m.is_original, u.id::text AS aid, u.display_name AS aname, trim(u.employee_id) AS aemp
      FROM messages m JOIN users u ON u.id = m.author_id WHERE m.thread_id = ${id}::uuid
      ORDER BY m.is_original DESC, m.created_at DESC, m.id DESC`;
    const item = (m: (typeof msgs)[number]): MessageItemDto => ({ id: m.id, author: ref(m.aid, m.aname, m.aemp), body: m.body, created_at: m.created_at });
    const original = msgs.find((m) => m.is_original);
    if (!original) return null;
    return {
      id: head.id,
      subject: head.subject,
      participants: people.map((p) => ref(p.id, p.display_name, p.emp)),
      original: item(original),
      replies: msgs.filter((m) => !m.is_original).map(item),
      last_read_at: head.last_read_at,
      related: head.related_kind && head.related_id ? (related.get(`${head.related_kind}:${head.related_id}`) ?? null) : null,
    };
  }

  /**
   * 0.15.4333: the related records of the given threads, one entry per kind:id. A record the caller may not see (the module view
   * and the region, the same check the Linked records panel uses) and an unknown id both come back null, so a participant is
   * not told which record a thread is about when it is hidden from them. Labels and links mirror the panel.
   */
  private async resolveRelated(refs: { kind: string | null; id: string | null }[]): Promise<Map<string, MessageThreadRelatedDto | null>> {
    const out = new Map<string, MessageThreadRelatedDto | null>();
    const want = new Map<string, { kind: 'site' | 'task' | 'record'; id: string }>();
    for (const r of refs) if (r.kind && r.id && ['site', 'task', 'record'].includes(r.kind)) want.set(`${r.kind}:${r.id}`, { kind: r.kind as 'site' | 'task' | 'record', id: r.id });
    if (!want.size) return out;
    type Row = { kind: 'site' | 'task' | 'record'; id: string; label: string; href: string; register_key: string | null; region_id: number | null; is_global: boolean };
    const rows: Row[] = [];
    const idsOf = (kind: string) => [...want.values()].filter((r) => r.kind === kind).map((r) => r.id);
    const siteIds = idsOf('site');
    if (siteIds.length) {
      const rs = await this.db.tx.$queryRaw<{ id: string; label: string; region_id: number | null }[]>`
        SELECT s.id::text AS id, s.site_code || ' ' || s.name AS label, s.region_id FROM sites s WHERE s.id = ANY(${siteIds}::uuid[])`;
      rows.push(...rs.map((r): Row => ({ kind: 'site', id: r.id, label: r.label, href: `/sites/${r.id}`, register_key: null, region_id: r.region_id, is_global: false })));
    }
    const taskIds = idsOf('task');
    if (taskIds.length) {
      const rs = await this.db.tx.$queryRaw<{ id: string; label: string; site_id: string; region_id: number | null }[]>`
        SELECT t.id::text AS id, coalesce(d.code || ' ' || d.name_en, t.id::text) AS label, t.site_id::text AS site_id, t.region_id
        FROM task_instances t JOIN task_definitions d ON d.id = t.task_def_id WHERE t.id = ANY(${taskIds}::uuid[])`;
      rows.push(...rs.map((r): Row => ({ kind: 'task', id: r.id, label: r.label, href: `/sites/${r.site_id}?task=${r.id}`, register_key: null, region_id: r.region_id, is_global: false })));
    }
    const recIds = idsOf('record');
    if (recIds.length) {
      const rs = await this.db.tx.$queryRaw<{ id: string; register_key: string; label: string; region_id: number | null; is_global: boolean | null }[]>`
        SELECT r.entity_id::text AS id, r.register_key,
               coalesce(nullif(r.data ->> 'record_code', ''), nullif(r.data ->> 'title', ''), r.entity_id::text) AS label,
               r.region_id, r.is_global
        FROM register_records r WHERE r.is_current AND r.entity_id = ANY(${recIds}::uuid[])`;
      rows.push(...rs.map((r): Row => ({ kind: 'record', id: r.id, label: r.label, href: `/registers/${r.register_key}?record=${r.id}`, register_key: r.register_key, region_id: r.region_id, is_global: r.is_global === true })));
    }
    const defs = rows.some((r) => r.kind === 'record')
      ? await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>`SELECT register_key, module_key FROM register_definitions`
      : [];
    const modOf = new Map(defs.map((d) => [d.register_key, d.module_key]));
    const mods = new Map<string, Regions>();
    const regs = async (m: string): Promise<Regions> => {
      if (!mods.has(m)) mods.set(m, await this.access.regions(m, 'view'));
      return mods.get(m) as Regions;
    };
    for (const r of rows) {
      const m = r.register_key ? (modOf.get(r.register_key) ?? 'admin') : 'sites';
      const allowed = regionAllows(await regs(m), r.region_id, r.kind === 'record' ? r.is_global : true);
      out.set(`${r.kind}:${r.id}`, allowed ? { kind: r.kind, id: r.id, label: r.label, href: r.href } : null);
    }
    for (const key of want.keys()) if (!out.has(key)) out.set(key, null);
    return out;
  }

  async get(auth: AuthContext, id: string): Promise<MessageThreadDto> {
    const t = await this.thread(auth, id);
    if (!t) throw problems.notFound();
    return t;
  }

  async start(auth: AuthContext, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(startSchema, raw);
    // 0.15.4333: an unknown or hidden related record is one answer, 404; the starter may only attach a record they can see.
    if (b.related) {
      const seen = await this.resolveRelated([b.related]);
      if (!seen.get(`${b.related.kind}:${b.related.id}`)) throw problems.notFound();
    }
    // msg_start refuses with insufficient_privilege (403 action_forbidden) when the person is not one of my contacts.
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>`SELECT msg_start(${b.to_user_id}::uuid, ${b.subject}::text, ${b.body}::text, ${b.related?.kind ?? null}::text, ${b.related?.id ?? null}::uuid)::text AS id`;
    return this.get(auth, rows[0]!.id);
  }

  async reply(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(replySchema, raw);
    if (!(await this.thread(auth, id))) throw problems.notFound();
    await this.db.tx.$executeRaw`SELECT msg_reply(${id}::uuid, ${b.body}::text)`;
    return this.get(auth, id);
  }

  async markRead(auth: AuthContext, id: string): Promise<void> {
    if (!(await this.thread(auth, id))) throw problems.notFound();
    await this.db.tx.$executeRaw`SELECT msg_mark_read(${id}::uuid)`;
  }
}

