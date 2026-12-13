import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { decodeCursor, encodeCursor, parseLimit } from '../common/cursor';
import { problems } from '../common/problem';
import { oneParam, Query, TS_TEXT } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { DbService } from '../db/db.service';
import type { UserRef } from '../users/users.repo';

// M3 (migration 2120, contract 0.15.2120): meetings in Connect, behind meetings.features (off by default).

const providerSchema = z.enum(['none', 'zoom', 'google_meet', 'teams', 'other']);
const meetingBody = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(5000).optional(),
  site_id: z.guid().nullable().optional(),
  starts_at: z.iso.datetime(),
  ends_at: z.iso.datetime(),
  provider: providerSchema.optional(),
  join_url: z.url().max(500).nullable().optional(),
  location: z.string().trim().max(200).nullable().optional(),
}).strict();
const createSchema = meetingBody.extend({
  participants: z.array(z.object({ user_id: z.guid(), role: z.enum(['required', 'optional']).optional() }).strict()).min(1).max(200),
}).strict();
const respondSchema = z.object({ rsvp: z.enum(['yes', 'no', 'maybe']) }).strict();
const minutesSchema = z.object({ minutes: z.string().max(20000) }).strict();
const decisionSchema = z.object({ body: z.string().trim().min(1).max(500) }).strict();
const linkTaskSchema = z.object({ task_id: z.guid() }).strict();
const presenceSchema = z.object({
  status: z.enum(['available', 'busy', 'away', 'dnd']),
  message: z.string().trim().max(140).nullable().optional(),
  until: z.iso.datetime().nullable().optional(),
}).strict();
const presencePrefsSchema = z.object({
  auto_away: z.boolean(),
  auto_away_minutes: z.number().int().min(1).max(240).optional(),
}).strict();
const featuresBody = z.object({
  reason: z.string().trim().min(3).max(500),
  value: z.record(z.string(), z.unknown()),
}).strict();

export interface MeetingParticipantDto { user: UserRef; role: string; rsvp: string; responded_at: Date | null }
export interface MeetingDecisionDto { id: string; position: number; body: string; task_id: string | null; created_by: UserRef | null; created_at: Date; linked_by: UserRef | null; linked_at: Date | null }
export interface MeetingDto {
  id: string; title: string; body: string; site_id: string | null; site_code: string | null;
  starts_at: Date; ends_at: Date; provider: string; join_url: string | null; location: string | null;
  status: string; version: number; organizer: UserRef; mine_role: string; mine_rsvp: string;
  participants: MeetingParticipantDto[]; minutes: string | null; minutes_at: Date | null; minutes_by: UserRef | null;
  decisions: MeetingDecisionDto[]; cancelled_at: Date | null;
}
export interface MeetingSummaryDto {
  id: string; title: string; site_code: string | null; starts_at: Date; ends_at: Date; status: string;
  provider: string; has_join: boolean; organizer: UserRef; mine_role: string; mine_rsvp: string;
  counts: { yes: number; no: number; maybe: number; pending: number }; has_minutes: boolean; version: number;
}
export type PresenceMap = Record<string, { status: string; message: string | null; until?: string | null; auto?: boolean; last_active_at?: string | null }>;
export interface MyPresenceDto { status: string; message: string | null; until: string | null; auto_away: boolean; auto_away_minutes: number }

const ref = (id: string, name: string, emp: string | null): UserRef => ({ id, display_name: name, employee_id: emp });

/** 2121: one row of the site-level meetings list (the Site page section). `mine` = the caller organizes or attends it. */
export interface SiteMeetingSummary { id: string; title: string; starts_at: string; ends_at: string; status: string; has_minutes: boolean; minutes_at: string | null; mine: boolean }

/** 2121: the site-level minutes read: the meeting header and the minutes, no participants or decisions (those stay participant-only). */
export interface SiteMeetingView { id: string; title: string; body: string; site_id: string | null; starts_at: string; ends_at: string; status: string; minutes: string | null; minutes_at: string | null; minutes_by: { id: string; name: string } | null }

@Injectable()
export class MeetingsService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  /** The meeting read: detail for one id, or the caller's list. RLS keeps both inside the caller's meetings. */
  async get(auth: AuthContext, id: string): Promise<MeetingDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const me = auth.user.id;
    const heads = await this.db.tx.$queryRaw<{ id: string; title: string; body: string; site_id: string | null; site_code: string | null; starts_at: Date; ends_at: Date; provider: string; join_url: string | null; location: string | null; status: string; version: number; minutes: string | null; minutes_at: Date | null; mby: string | null; mbyn: string | null; mbye: string | null; oid: string; oname: string; oemp: string | null; mrole: string | null; mrsvp: string | null; cancelled_at: Date | null }[]>(Prisma.sql`
      SELECT m.id::text AS id, m.title, m.body, m.site_id::text, s.site_code, m.starts_at, m.ends_at, m.provider, m.join_url, m.location,
             m.status, m.version, m.minutes, m.minutes_at, mu.id::text AS mby, mu.display_name AS mbyn, trim(mu.employee_id) AS mbye,
             o.id::text AS oid, o.display_name AS oname, trim(o.employee_id) AS oemp,
             mp.role AS mrole, mp.rsvp AS mrsvp, m.cancelled_at
      FROM connect_meetings m
      JOIN users o ON o.id = m.created_by
      LEFT JOIN sites s ON s.id = m.site_id
      LEFT JOIN users mu ON mu.id = m.minutes_by
      LEFT JOIN connect_meeting_participants mp ON mp.meeting_id = m.id AND mp.user_id = ${me}::uuid
      WHERE m.id = ${id}::uuid`);
    const h = heads[0];
    if (!h) throw problems.notFound();
    const parts = await this.db.tx.$queryRaw<{ id: string; name: string; emp: string | null; role: string; rsvp: string; responded_at: Date | null }[]>(Prisma.sql`
      SELECT u.id::text AS id, u.display_name AS name, trim(u.employee_id) AS emp, mp.role, mp.rsvp, mp.responded_at
      FROM connect_meeting_participants mp JOIN users u ON u.id = mp.user_id WHERE mp.meeting_id = ${id}::uuid
      ORDER BY mp.role = 'organizer' DESC, u.display_name`);
    const decs = await this.db.tx.$queryRaw<{ id: string; position: number; body: string; task_id: string | null; cid: string | null; cname: string | null; cemp: string | null; created_at: Date; lid: string | null; lname: string | null; lemp: string | null; linked_at: Date | null }[]>(Prisma.sql`
      SELECT d.id::text AS id, d.position, d.body, d.task_id::text, d.created_at, d.linked_at,
             cu.id::text AS cid, cu.display_name AS cname, trim(cu.employee_id) AS cemp,
             lu.id::text AS lid, lu.display_name AS lname, trim(lu.employee_id) AS lemp
      FROM connect_meeting_decisions d LEFT JOIN users cu ON cu.id = d.created_by LEFT JOIN users lu ON lu.id = d.linked_by
      WHERE d.meeting_id = ${id}::uuid ORDER BY d.position`);
    return {
      id: h.id, title: h.title, body: h.body, site_id: h.site_id, site_code: h.site_code,
      starts_at: h.starts_at, ends_at: h.ends_at, provider: h.provider, join_url: h.join_url, location: h.location,
      status: h.status, version: h.version, organizer: ref(h.oid, h.oname, h.oemp),
      mine_role: h.mrole ?? (h.oid === me ? 'organizer' : 'none'), mine_rsvp: h.mrsvp ?? (h.oid === me ? 'yes' : 'none'),
      participants: parts.map((p) => ({ user: ref(p.id, p.name, p.emp), role: p.role, rsvp: p.rsvp, responded_at: p.responded_at })),
      minutes: h.minutes, minutes_at: h.minutes_at, minutes_by: h.mby ? ref(h.mby, h.mbyn ?? '', h.mbye) : null,
      decisions: decs.map((d) => ({ id: d.id, position: d.position, body: d.body, task_id: d.task_id, created_by: d.cid ? ref(d.cid, d.cname ?? '', d.cemp) : null, created_at: d.created_at, linked_by: d.lid ? ref(d.lid, d.lname ?? '', d.lemp) : null, linked_at: d.linked_at })),
      cancelled_at: h.cancelled_at,
    };
  }

  /**
   * 2121: the site-level read of meeting minutes (owner decision 2026-12-03). Any site viewer reads the headers of the
   * meetings of a site they can view, and one meeting's minutes at a time; each door writes one audit_log row per read.
   * The caller-scoped reads above and the RLS of 2120 are unchanged.
   */
  async siteList(siteId: string): Promise<{ items: SiteMeetingSummary[] }> {
    if (!uuidSchema.safeParse(siteId).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ r: SiteMeetingSummary[] }[]>`SELECT public.meeting_site_minutes_list(${siteId}::uuid) AS r`;
    return { items: rows[0]?.r ?? [] };
  }

  async siteView(id: string): Promise<SiteMeetingView> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ r: SiteMeetingView }[]>`SELECT public.meeting_site_minutes_read(${id}::uuid) AS r`;
    return rows[0]!.r;
  }

  async list(auth: AuthContext, q: Query): Promise<{ items: MeetingSummaryDto[]; page: { limit: number; next_cursor: string | null } }> {
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeCursor(oneParam(q, 'cursor'), 2);
    const me = auth.user.id;
    const past = oneParam(q, 'past') === 'true';
    const siteId = oneParam(q, 'site_id');
    if (cursor && !uuidSchema.safeParse(cursor[1]).success) throw problems.badRequest('The cursor is not valid.');
    if (siteId && !uuidSchema.safeParse(siteId).success) throw problems.badRequest('The site is not valid.');
    const page = cursor
      ? Prisma.sql`AND (m.starts_at, m.id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)`
      : Prisma.empty;
    const rows = await this.db.tx.$queryRaw<{ id: string; title: string; site_code: string | null; starts_at: Date; ends_at: Date; status: string; provider: string; has_join: boolean; version: number; cursor_ts: string; oid: string; oname: string; oemp: string | null; mrole: string | null; mrsvp: string | null; yes: bigint; no: bigint; maybe: bigint; pending: bigint; has_minutes: boolean }[]>(Prisma.sql`
      SELECT m.id::text AS id, m.title, s.site_code, m.starts_at, m.ends_at, m.status, m.provider, (m.join_url IS NOT NULL) AS has_join,
             m.version, ${Prisma.raw(TS_TEXT('m.starts_at'))} AS cursor_ts, (m.minutes IS NOT NULL) AS has_minutes,
             o.id::text AS oid, o.display_name AS oname, trim(o.employee_id) AS oemp, mp.role AS mrole, mp.rsvp AS mrsvp,
             count(*) FILTER (WHERE p2.rsvp = 'yes') AS yes, count(*) FILTER (WHERE p2.rsvp = 'no') AS no,
             count(*) FILTER (WHERE p2.rsvp = 'maybe') AS maybe, count(*) FILTER (WHERE p2.rsvp = 'pending') AS pending
      FROM connect_meetings m
      JOIN users o ON o.id = m.created_by
      LEFT JOIN sites s ON s.id = m.site_id
      LEFT JOIN connect_meeting_participants mp ON mp.meeting_id = m.id AND mp.user_id = ${me}::uuid
      LEFT JOIN connect_meeting_participants p2 ON p2.meeting_id = m.id
      WHERE ${past ? Prisma.sql`m.ends_at < now()` : Prisma.sql`m.ends_at >= now()`} ${siteId ? Prisma.sql`AND m.site_id = ${siteId}::uuid` : Prisma.empty} ${page}
      GROUP BY m.id, s.site_code, o.id, mp.role, mp.rsvp
      ORDER BY m.starts_at DESC, m.id DESC LIMIT ${limit + 1}`);
    const items = rows.slice(0, limit).map((r): MeetingSummaryDto => ({
      id: r.id, title: r.title, site_code: r.site_code, starts_at: r.starts_at, ends_at: r.ends_at, status: r.status,
      provider: r.provider, has_join: r.has_join, organizer: ref(r.oid, r.oname, r.oemp),
      mine_role: r.mrole ?? (r.oid === me ? 'organizer' : 'none'), mine_rsvp: r.mrsvp ?? (r.oid === me ? 'yes' : 'none'),
      counts: { yes: Number(r.yes), no: Number(r.no), maybe: Number(r.maybe), pending: Number(r.pending) },
      has_minutes: r.has_minutes, version: r.version,
    }));
    const last = rows[limit - 1];
    return { items, page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.cursor_ts, last.id]) : null } };
  }

  async create(auth: AuthContext, raw: unknown): Promise<MeetingDto> {
    const b = parse(createSchema, raw);
    try {
      const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT meeting_create(${b.title}::text, ${b.body ?? ''}::text, ${b.site_id ?? null}::uuid, ${b.starts_at}::timestamptz, ${b.ends_at}::timestamptz,
          ${b.provider ?? 'none'}::text, ${b.join_url ?? null}::text, ${b.location ?? null}::text, ${JSON.stringify(b.participants)}::jsonb)::text AS id`);
      return this.get(auth, rows[0]!.id);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async update(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<MeetingDto> {
    const b = parse(meetingBody, raw);
    if (!(await this.peek(auth, id))) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`
        SELECT meeting_update(${id}::uuid, ${b.title}::text, ${b.body ?? ''}::text, ${b.site_id ?? null}::uuid, ${b.starts_at}::timestamptz, ${b.ends_at}::timestamptz,
          ${b.provider ?? 'none'}::text, ${b.join_url ?? null}::text, ${b.location ?? null}::text, ${parseIfMatch(ifMatch)}::int)`);
      return this.get(auth, id);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async cancel(auth: AuthContext, id: string, raw: unknown): Promise<MeetingDto> {
    const b = parse(z.object({ reason: z.string().trim().max(500).optional() }).strict(), raw ?? {});
    if (!(await this.peek(auth, id))) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT meeting_cancel(${id}::uuid, ${b.reason ?? null}::text)`);
      return this.get(auth, id);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async respond(auth: AuthContext, id: string, raw: unknown): Promise<MeetingDto> {
    const b = parse(respondSchema, raw);
    if (!(await this.peek(auth, id))) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT meeting_respond(${id}::uuid, ${b.rsvp}::text)`);
      return this.get(auth, id);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async setMinutes(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<MeetingDto> {
    const b = parse(minutesSchema, raw);
    if (!(await this.peek(auth, id))) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT meeting_minutes_set(${id}::uuid, ${b.minutes}::text, ${parseIfMatch(ifMatch)}::int)`);
      return this.get(auth, id);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async addDecision(auth: AuthContext, id: string, raw: unknown): Promise<MeetingDto> {
    const b = parse(decisionSchema, raw);
    if (!(await this.peek(auth, id))) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT meeting_decision_add(${id}::uuid, ${b.body}::text)`);
      return this.get(auth, id);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async linkTask(auth: AuthContext, decisionId: string, raw: unknown): Promise<void> {
    const b = parse(linkTaskSchema, raw);
    if (!uuidSchema.safeParse(decisionId).success) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT meeting_decision_link_task(${decisionId}::uuid, ${b.task_id}::uuid)`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** RLS visibility probe for the 404-before-door pattern. */
  private async peek(auth: AuthContext, id: string): Promise<boolean> {
    if (!uuidSchema.safeParse(id).success) return false;
    const r = await this.db.tx.$queryRaw<{ id: string }[]>`SELECT m.id::text AS id FROM connect_meetings m WHERE m.id = ${id}::uuid`;
    return r.length > 0;
  }

  /** The meeting feature switches (any signed-in user reads them; only admins write). */
  async features(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT public.meetings_features() AS f`;
    return rows[0]?.f ?? { enabled: false };
  }

  async settingsState(): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT meetings_features_state() AS r`;
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(featuresBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(
        Prisma.sql`SELECT admin_set_meetings_features(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** My availability status (the M7 picker, shipped with M3). */
  async setPresence(auth: AuthContext, raw: unknown): Promise<void> {
    const b = parse(presenceSchema, raw);
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT presence_set(${b.status}::text, ${b.message ?? null}::text, ${b.until ?? null}::timestamptz)`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** 8072: the client heartbeat, rate-limited by the client itself. No row is created while the door is off. */
  async touchPresence(auth: AuthContext): Promise<void> {
    await this.db.tx.$executeRaw(Prisma.sql`SELECT presence_touch()`);
  }

  async presenceOf(auth: AuthContext, userIds: string[]): Promise<PresenceMap> {
    // 8072: no silent slice - an over-wide read reaches the door and refuses 422.
    const ids = userIds.filter((x) => uuidSchema.safeParse(x).success);
    if (!ids.length) return {};
    const rows = await this.db.tx.$queryRaw<{ r: PresenceMap }[]>(Prisma.sql`SELECT presence_of(${ids}::uuid[]) AS r`);
    return rows[0]?.r ?? {};
  }

  /** My own status and the auto-Away setting (M7). */
  async myPresence(auth: AuthContext): Promise<MyPresenceDto> {
    const rows = await this.db.tx.$queryRaw<{ r: MyPresenceDto }[]>(Prisma.sql`SELECT presence_mine() AS r`);
    return rows[0]?.r ?? { status: 'available', message: null, until: null, auto_away: false, auto_away_minutes: 10 };
  }

  /** Auto-Away on idle: on or off, and after how many minutes (default 10). */
  async setPresencePrefs(auth: AuthContext, raw: unknown): Promise<void> {
    const b = parse(presencePrefsSchema, raw);
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT presence_prefs_set(${b.auto_away}::boolean, ${b.auto_away_minutes ?? null}::integer)`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** Activity heartbeat: the person is here, so the auto-Away clock restarts. */
  async touchPresence(auth: AuthContext): Promise<void> {
    await this.db.tx.$executeRaw(Prisma.sql`SELECT presence_touch()`);
  }
}
