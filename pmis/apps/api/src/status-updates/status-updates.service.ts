import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { decodeTypedCursor, encodeCursor, parseLimit } from '../common/cursor';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { TS_TEXT, isCalendarDate, oneParam } from '../common/query';
import { resolveMentions } from '../common/mentions';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { TaskViewService, UserRefDto } from '../workflow/task-view.service';
import { WorkflowService } from '../workflow/workflow.service';

const health = z.enum(['on_track', 'at_risk', 'off_track']);
const postSchema = z
  .object({
    scope: z.enum(['region', 'team']),
    region_id: z.number().int().min(1).max(99).optional(),
    // audit B7 (migration 1501): the team is a code of the StatusUpdateTeam list (Settings > Registers > Lists), validated by x_status_post; the list seeds cw and te, so existing codes stay valid
    team: z.string().min(1).max(50).optional(),
    health,
    summary: z.string().trim().min(1).max(4000),
  })
  .strict();
const patchSchema = z
  .object({ health: health.optional(), summary: z.string().trim().min(1).max(4000).optional() })
  .strict()
  .refine((v) => v.health !== undefined || v.summary !== undefined, 'send health or summary');

interface Row {
  id: string;
  scope: string;
  region_id: number | null;
  team: string | null;
  week_start: string;
  week_end: string;
  health: string;
  summary: string;
  author_id: string;
  version: number;
  created_at: Date;
  updated_at: Date;
  editable: boolean;
  ts: string;
}

export interface StatusUpdateDto extends Omit<Row, 'author_id' | 'ts'> {
  author: UserRefDto;
}

/** Region health (contract 0.15.241, item 12): one row per visible region; the update fields are null when nothing was posted this week. */
export interface RegionHealthDto {
  region_id: number;
  health: string | null;
  summary: string | null;
  author: UserRefDto | null;
  updated_at: Date | null;
  missing_update: boolean;
}

interface RegionHealthRow {
  region_id: number;
  health: string;
  summary: string;
  author_id: string;
  updated_at: Date;
}

/** X7: weekly status updates. Reads follow the Sites regions of the caller; writes go through x_status_post / x_status_edit (lead only, audited). */
@Injectable()
export class StatusUpdatesService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly view: TaskViewService, private readonly workflow: WorkflowService) {}

  private select(auth: AuthContext, where: Prisma.Sql, tail: Prisma.Sql = Prisma.empty): Promise<Row[]> {
    return this.db.tx.$queryRaw<Row[]>(Prisma.sql`
      SELECT u.id::text AS id, u.scope, u.region_id, u.team, u.week_start::text AS week_start, (u.week_start + 6)::text AS week_end, u.health, u.summary,
        u.author_id::text AS author_id, u.version, u.created_at, u.updated_at,
        (u.author_id = ${auth.user.id}::uuid AND cal_today() <= u.week_start + 6) AS editable,
        to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ts
      FROM status_updates u WHERE ${where} ${tail}`);
  }

  private async dtos(rows: Row[]): Promise<StatusUpdateDto[]> {
    const refs = await this.view.userRefs([...new Set(rows.map((r) => r.author_id))]);
    const unknown: UserRefDto = { id: '00000000-0000-0000-0000-000000000000', display_name: 'Unknown', employee_id: null };
    return rows.map(({ author_id, ts, ...r }) => {
      void ts;
      return { ...r, author: refs.get(author_id) ?? unknown };
    });
  }

  async list(auth: AuthContext, q: Record<string, unknown>) {
    const regions = await this.access.requireRegions('sites', 'view');
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeTypedCursor(oneParam(q, 'cursor'), ['date', 'ts', 'uuid']);
    const conds: Prisma.Sql[] = [Prisma.sql`true`];
    if (regions !== null) conds.push(Prisma.sql`(u.region_id IS NULL OR u.region_id = ANY(${regions}::int[]))`);
    const scope = oneParam(q, 'scope');
    if (scope) {
      if (!['region', 'team'].includes(scope)) throw problems.validation([{ path: '/scope', code: 'invalid', message: 'scope is region or team.' }]);
      conds.push(Prisma.sql`u.scope = ${scope}`);
    }
    const region = oneParam(q, 'region_id');
    if (region) {
      if (!/^([1-9]|[1-9][0-9])$/.test(region)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'region_id is 1 to 99.' }]);
      conds.push(Prisma.sql`u.region_id = ${Number(region)}`);
    }
    const team = oneParam(q, 'team');
    if (team) {
      // audit B7 (migration 1501): the team filter accepts any code of the StatusUpdateTeam list (active or not: a deactivated team keeps its updates)
      const known = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM list_values WHERE catalogue_code = 'StatusUpdateTeam' AND code = ${team}`);
      if (!known[0]?.n) throw problems.validation([{ path: '/team', code: 'not_in_list', message: 'Not a team of the Status update teams list.' }]);
      conds.push(Prisma.sql`u.team = ${team}`);
    }
    const week = oneParam(q, 'week_start');
    if (week) {
      if (!isCalendarDate(week)) throw problems.validation([{ path: '/week_start', code: 'invalid', message: 'week_start is a date.' }]);
      conds.push(Prisma.sql`u.week_start = ${week}::date`);
    }
    if (cursor) conds.push(Prisma.sql`(u.week_start, u.created_at, u.id) < (${cursor[0] as string}::date, ${cursor[1] as string}::timestamptz, ${cursor[2] as string}::uuid)`);
    const rows = await this.select(auth, Prisma.join(conds, ' AND '), Prisma.sql`ORDER BY u.week_start DESC, u.created_at DESC, u.id DESC LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: await this.dtos(page), page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.week_start, last.ts, last.id]) : null } };
  }

  // ------------------------------------------------------------------ comments (WH-29 item B, contract 0.15.1606, migration 1606)

  /** The update must be visible to the caller (the Sites regions, as every read here); answers not_found otherwise. */
  private async visibleUpdate(auth: AuthContext, id: string): Promise<{ id: string; region_id: number | null }> {
    const regions = await this.access.requireRegions('sites', 'view');
    const reach = regions === null ? Prisma.empty : Prisma.sql`AND (u.region_id IS NULL OR u.region_id = ANY(${regions}::int[]))`;
    const rows = await this.db.tx.$queryRaw<{ id: string; region_id: number | null }[]>(Prisma.sql`SELECT u.id::text AS id, u.region_id FROM status_updates u WHERE u.id = ${id}::uuid ${reach}`);
    if (rows.length === 0) throw problems.notFound('The status update does not exist or is not visible to you.');
    return rows[0]!;
  }

  /** GET /status-updates/:id/comments: the thread of the update (entity_type 'status_update'), oldest first. */
  async comments(auth: AuthContext, id: string, q: Record<string, unknown>) {
    await this.visibleUpdate(auth, id);
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeTypedCursor(oneParam(q, 'cursor'), ['ts', 'uuid']);
    const after = cursor ? Prisma.sql`AND (c.created_at, c.id) > (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)` : Prisma.empty;
    const rows = await this.db.tx.$queryRaw<{ id: string; author_id: string; body: string; is_rejection_note: boolean; created_at: Date; resolved_at: Date | null; resolved_by: string | null; parent_id: string | null; cell_key: string | null; ts: string }[]>(Prisma.sql`
      SELECT c.id::text AS id, c.author_id::text AS author_id, c.body, c.is_rejection_note, c.created_at, c.resolved_at, c.resolved_by::text, c.parent_id::text, c.cell_key, ${Prisma.raw(TS_TEXT('c.created_at'))} AS ts
      FROM comments c WHERE c.entity_type = 'status_update' AND c.entity_id = ${id}::uuid ${after} ORDER BY c.created_at, c.id LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: await this.workflow.commentDtos(page, auth.user.id), page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.ts, last.id]) : null } };
  }

  /** POST /status-updates/:id/comments: the door su_add_comment (1606) checks the visibility and audits. */
  async addComment(auth: AuthContext, id: string, rawBody: unknown) {
    const body = parse(z.object({ body: z.string().trim().min(1).max(4000), mention_user_ids: z.array(z.guid()).max(20).optional() }).strict(), rawBody);
    await this.visibleUpdate(auth, id);
    const mentions = await resolveMentions(this.db.tx, body.body, body.mention_user_ids);
    let cid: string;
    try {
      cid = (await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`SELECT su_add_comment(${id}::uuid, ${body.body}::text, ${mentions}::uuid[])::text AS r`))[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
    const rows = await this.db.tx.$queryRaw<{ id: string; author_id: string; body: string; is_rejection_note: boolean; created_at: Date; resolved_at: Date | null; resolved_by: string | null; parent_id: string | null; cell_key: string | null }[]>(
      Prisma.sql`SELECT id::text AS id, author_id::text AS author_id, body, is_rejection_note, created_at, resolved_at, resolved_by::text, parent_id::text, cell_key FROM comments WHERE id = ${cid}::uuid`);
    const [dto] = await this.workflow.commentDtos(rows, auth.user.id);
    return dto;
  }

  /** GET /status-updates/region-health (contract 0.15.241): the current-week region updates of the Weekly status, one row per visible region. */
  async regionHealth(): Promise<{ week_start: string; items: RegionHealthDto[] }> {
    const regions = await this.access.requireRegions('sites', 'view');
    const all = (await this.db.tx.region.findMany({ where: { is_active: true }, orderBy: [{ sort_order: 'asc' }, { id: 'asc' }], select: { id: true } })).map((r) => r.id);   // N-109: the active regions of the Lists
    const visible = regions === null ? all : all.filter((r) => regions.includes(r));
    // The week opens on Sunday (the weekend is Friday and Saturday, migration 0031).
    const ws = await this.db.tx.$queryRaw<{ ws: string }[]>`SELECT ((public.cal_today() - extract(dow FROM public.cal_today())::int)::date)::text AS ws`;
    const week_start = ws[0]!.ws;
    if (!visible.length) return { week_start, items: [] };
    const rows = await this.db.tx.$queryRaw<RegionHealthRow[]>(Prisma.sql`
      SELECT DISTINCT ON (u.region_id) u.region_id, u.health, u.summary, u.author_id::text, u.updated_at
      FROM status_updates u
      WHERE u.scope = 'region' AND u.week_start = ${week_start}::date AND u.region_id = ANY(${visible}::int[])
      ORDER BY u.region_id, u.created_at DESC, u.id DESC`);
    const refs = await this.view.userRefs(rows.map((r) => r.author_id));
    const byRegion = new Map(rows.map((r) => [r.region_id, r]));
    const items: RegionHealthDto[] = visible.map((region_id) => {
      const r = byRegion.get(region_id);
      if (!r) return { region_id, health: null, summary: null, author: null, updated_at: null, missing_update: true };
      return { region_id, health: r.health, summary: r.summary, author: refs.get(r.author_id) ?? null, updated_at: r.updated_at, missing_update: false };
    });
    return { week_start, items };
  }

  private async one(auth: AuthContext, id: string): Promise<StatusUpdateDto> {
    const rows = await this.select(auth, Prisma.sql`u.id = ${id}::uuid`);
    const [dto] = await this.dtos(rows);
    if (!dto) throw problems.notFound();
    return dto;
  }

  private async call<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async post(auth: AuthContext, raw: unknown): Promise<StatusUpdateDto> {
    const b = parse(postSchema, raw);
    await this.access.requireRegions('sites', 'view');
    const id = await this.call<string>(
      Prisma.sql`SELECT x_status_post(${b.scope}::text, ${b.region_id ?? null}::int, ${b.team ?? null}::text, ${b.health}::text, ${b.summary}::text)::text AS r`);
    return this.one(auth, id);
  }

  async patch(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<StatusUpdateDto> {
    const version = parseIfMatch(ifMatch);
    const b = parse(patchSchema, raw);
    await this.access.requireRegions('sites', 'view');
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.call<unknown>(
      Prisma.sql`SELECT true AS r FROM (SELECT x_status_edit(${id}::uuid, ${version}::int, ${b.health ?? null}::text, ${b.summary ?? null}::text)) v`);
    return this.one(auth, id);
  }
}
