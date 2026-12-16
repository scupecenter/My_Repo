import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import type { AuthContext } from '../auth/auth.types';
import { DbCallService } from '../db/db-call.service';

type Json = Record<string, unknown>;
const clientActionId = z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/);

export const attendanceFieldLinkSchema = z
  .object({
    task_id: z.string().uuid().optional(),
    ptw_record_id: z.string().uuid().optional(),
    team_record_id: z.string().uuid().optional(),
    ehs_attachment_id: z.string().uuid().optional(),
    team_count: z.number().int().min(1).max(500).optional(),
    team_member_user_ids: z.array(z.string().uuid()).max(500).optional(),
    client_action_id: clientActionId.optional(),
    source: z.enum(['online', 'offline', 'mobile']).optional(),
  })
  .strict();

export const attendanceClockInFieldSchema = z
  .object({
    site_id: z.string().uuid().optional(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy_m: z.number().min(0).max(100000),
    reason: z.string().trim().min(3).max(500).optional(),
    captured_at: z.string().datetime({ offset: true }).optional(),
    client_action_id: clientActionId.optional(),
    task_id: z.string().uuid().optional(),
    ptw_record_id: z.string().uuid().optional(),
    team_record_id: z.string().uuid().optional(),
    ehs_attachment_id: z.string().uuid().optional(),
    team_count: z.number().int().min(1).max(500).optional(),
    team_member_user_ids: z.array(z.string().uuid()).max(500).optional(),
    link_client_action_id: clientActionId.optional(),
    source: z.enum(['online', 'offline', 'mobile']).optional(),
  })
  .strict();

export const attendanceFieldLinkConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    require_task: z.boolean().optional(),
    require_site: z.boolean().optional(),
    require_ptw: z.boolean().optional(),
    require_contractor_team: z.boolean().optional(),
    require_ptw_valid_on_punch_date: z.boolean().optional(),
    require_team_active: z.boolean().optional(),
    require_ehs_photo: z.boolean().optional(),
    require_team_count: z.boolean().optional(),
    max_team_count: z.number().int().min(1).max(500).optional(),
    link_window_days: z.number().int().min(1).max(31).optional(),
    offline_enabled: z.boolean().optional(),
    notify_on_link: z.boolean().optional(),
    notify_out_of_range: z.boolean().optional(),
    auto_flag_out_of_range: z.boolean().optional(),
    distance_report_enabled: z.boolean().optional(),
    ai_draft_enabled: z.boolean().optional(),
    reason: z.string().min(3).max(500),
  })
  .strict();

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const attendanceFieldAskDraftSchema = z
  .object({ from: dateSchema, to: dateSchema })
  .strict()
  .refine((b) => b.to >= b.from, { message: 'to is before from' });

/**
 * ISDP-07 (migration 9957): link a clock-in to the explicitly chosen task, its site, an active
 * Permit to Work, the contractors team, an EHS photo and the team count/members, plus the
 * aggregated distance report. The database decides every rule (own punch only, explicit task,
 * same-site Approved/Active PTW covering the punch day, current active team, EHS photo of this
 * punch, settings); this only carries the call.
 * GPS, shifts and approvals stay the merged attendance doors (9416/9417/9418).
 */
@Injectable()
export class AttendanceFieldLinkService {
  constructor(private readonly dbCall: DbCallService) {}

  private async run<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T> {
    try {
      return await this.dbCall.call<T>(auth, sql);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/precondition_failed/.test(msg)) throw new ProblemException(412, 'precondition_failed', { detail: 'The settings changed since you read them. Reload and try again.' });
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  clockInField(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(attendanceClockInFieldSchema, raw);
    return this.run<Json>(auth, Prisma.sql`SELECT attendance_clock_in_field(${b.site_id ?? null}::uuid, ${b.latitude}::numeric, ${b.longitude}::numeric, ${b.accuracy_m}::numeric, ${b.reason ?? null}::text, ${b.captured_at ?? null}::timestamptz, ${b.client_action_id ?? null}::text, ${b.task_id ?? null}::uuid, ${b.ptw_record_id ?? null}::uuid, ${b.team_record_id ?? null}::uuid, ${b.ehs_attachment_id ?? null}::uuid, ${b.team_count ?? null}::integer, ${b.team_member_user_ids ?? []}::uuid[], ${b.link_client_action_id ?? null}::text, ${b.source ?? 'mobile'}::text) AS r`);
  }

  link(auth: AuthContext, entryId: string, raw: unknown): Promise<Json> {
    const b = parse(attendanceFieldLinkSchema, raw);
    return this.run<Json>(auth, Prisma.sql`SELECT attendance_field_link(${entryId}::uuid, ${b.task_id ?? null}::uuid, ${b.ptw_record_id ?? null}::uuid, ${b.team_record_id ?? null}::uuid, ${b.ehs_attachment_id ?? null}::uuid, ${b.team_count ?? null}::integer, ${b.team_member_user_ids ?? []}::uuid[], ${b.client_action_id ?? null}::text, ${b.source ?? 'online'}::text) AS r`);
  }

  options(auth: AuthContext, site: unknown): Promise<Json> {
    const s = parse(z.string().uuid(), site);
    return this.run<Json>(auth, Prisma.sql`SELECT attendance_field_options(${s}::uuid) AS r`);
  }

  async distanceReportCsv(auth: AuthContext, from: unknown, to: unknown, site: unknown): Promise<string> {
    const rep = await this.distanceReport(auth, from, to, site);
    const rows = (rep.rows ?? []) as Record<string, unknown>[];
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const head = ['entry_id', 'display_name', 'site_code', 'local_date', 'in_at', 'out_at', 'in_distance_m', 'in_radius_m', 'in_on_site', 'task_id', 'ptw_no', 'team_name', 'contractor_name', 'team_count'];
    const lines = rows.map((r) => {
      const l = (r.field_link ?? {}) as Record<string, unknown>;
      return [r.id, r.display_name, r.site_code, r.local_date, r.in_at, r.out_at, r.in_distance_m, r.in_radius_m, r.in_on_site, l.task_id, l.ptw_no, l.team_name, l.contractor_name, l.team_count].map(esc).join(',');
    });
    return '\uFEFF' + [head.join(','), ...lines].join('\r\n') + '\r\n';
  }

  config(auth: AuthContext): Promise<Json> {
    return this.run<Json>(auth, Prisma.sql`SELECT attendance_field_link_config_get() AS r`);
  }

  saveConfig(auth: AuthContext, version: number | null, raw: unknown): Promise<Json> {
    const { reason, ...cfg } = parse(attendanceFieldLinkConfigSchema, raw);
    return this.run<Json>(auth, Prisma.sql`SELECT attendance_field_link_config_set(${JSON.stringify(cfg)}::jsonb, ${version}::integer, ${reason}::text) AS r`);
  }

  distanceReport(auth: AuthContext, from: unknown, to: unknown, site: unknown): Promise<Json> {
    const f = parse(dateSchema, from);
    const t = parse(dateSchema, to);
    const s = site === undefined || site === '' ? null : parse(z.string().uuid(), site);
    return this.run<Json>(auth, Prisma.sql`SELECT attendance_distance_report(${f}::date, ${t}::date, ${s}::uuid) AS r`);
  }

  dashboard(auth: AuthContext): Promise<Json> {
    return this.run<Json>(auth, Prisma.sql`SELECT attendance_field_dashboard() AS r`);
  }

  askDraft(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(attendanceFieldAskDraftSchema, raw);
    return this.run<Json>(auth, Prisma.sql`SELECT attendance_field_ask_draft(${b.from}::date, ${b.to}::date) AS r`);
  }
}
