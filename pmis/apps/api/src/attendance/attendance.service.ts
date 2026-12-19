import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { DoorService } from '../platform/db-door';
import { payrollCsv, type PayrollRow } from './attendance.csv';

type Json = Record<string, unknown>;

export const attendancePunchSchema = z
  .object({
    site_id: z.string().uuid().optional(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy_m: z.number().min(0).max(100000),
    // Off-site reason (required by the database when the punch is beyond the radius and the setting says so).
    reason: z.string().trim().min(3).max(500).optional(),
    // Device time of the reading; the effective punch time for an offline-queued punch (bounded by the offline settings).
    captured_at: z.string().datetime({ offset: true }).optional(),
    // Idempotency key: a replay by the same person returns the first punch.
    client_action_id: z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/).optional(),
  })
  .strict();
const position = attendancePunchSchema;
// site_id is optional: without it the punch is a clock-in from another place, which the database allows only when
// the off_site_clock_enabled setting is on (default off), with a reason, waiting for an admin decision.
const clockIn = position;
const shift = z
  .object({
    code: z.string().regex(/^[a-z][a-z0-9_]{0,23}$/),
    start: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
    end: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
    grace_min: z.number().int().min(0).max(120).optional(),
    name_en: z.string().max(60).nullable().optional(),
    name_ar: z.string().max(60).nullable().optional(),
  })
  .strict();
export const attendanceConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    radius_m: z.number().int().min(5).max(5000).optional(),
    site_radius: z.record(z.string().uuid(), z.number().int().min(5).max(5000)).optional(),
    beyond_radius: z.enum(['refuse', 'mark_off_site']).optional(),
    clock_in_enabled: z.boolean().optional(),
    clock_out_enabled: z.boolean().optional(),
    off_site_clock_enabled: z.boolean().optional(),
    off_site_approval: z.boolean().optional(),
    off_site_reason_required: z.boolean().optional(),
    accuracy_floor_m: z.number().int().min(5).max(1000).optional(),
    offline_queue_enabled: z.boolean().optional(),
    offline_max_age_hours: z.number().int().min(1).max(168).optional(),
    captured_at_future_tolerance_min: z.number().int().min(0).max(60).optional(),
    notifications_enabled: z.boolean().optional(),
    notify_approver_on_off_site: z.boolean().optional(),
    notify_employee_on_decision: z.boolean().optional(),
    audit_enabled: z.literal(true).optional(),
    shifts: z.array(shift).min(1).max(6).optional(),
    shift_assign: z.record(z.string().uuid(), z.string().regex(/^[a-z][a-z0-9_]{0,23}$/)).optional(),
    holiday_clock_in: z.enum(['allow', 'flag']).optional(),
    approval_sla_hours: z.number().int().min(1).max(720).optional(),
    approval_notify: z.boolean().optional(),
    reason: z.string().min(3).max(500),
  })
  .strict();
const decideSchema = z.object({ approve: z.boolean(), note: z.string().min(3).max(500) }).strict();
const adjustSchema = z
  .object({ in_at: z.string().datetime({ offset: true }).optional(), out_at: z.string().datetime({ offset: true }).optional(), reason: z.string().min(3).max(500) })
  .strict()
  .refine((b) => b.in_at !== undefined || b.out_at !== undefined, { message: 'in_at or out_at is required' });
const decideManySchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(50), approve: z.boolean(), note: z.string().min(3).max(500) }).strict();
const statusSchema = z.enum(['pending', 'decided', 'all']);
const perspectiveSchema = z.enum(['pmo', 'project']);
// PMO register linkage (12638): all-or-none is enforced again in the database door and by CHECK;
// a partial set is refused here before any door is called.
const linkageSchema = z.object({
  kind: z.enum(['attendance', 'timesheet']),
  id: z.string().uuid(),
  project_id: z.string().uuid().nullable().optional(),
  plan_item_id: z.string().uuid().nullable().optional(),
  pmo_request_ref: z.string().trim().min(3).max(200).nullable().optional(),
  responsible_id: z.string().uuid().nullable().optional(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
}).strict();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const yearSchema = z.string().regex(/^(20\d{2}|2100)$/);
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** M4 Attendance (migration 9416, contract 0.15.9416). The database decides every rule (site access, radius, accuracy, one open punch); this only carries the call. */
@Injectable()
export class AttendanceService extends DoorService {
  constructor(db: DbService) {
    super(db, { preconditionDetail: 'The settings changed since you read them. Reload and try again.' });
  }


  today(): Promise<Json> {
    return this.run<Json>(Prisma.sql`SELECT attendance_today() AS r`);
  }

  sites(): Promise<Json[]> {
    return this.run<Json[]>(Prisma.sql`SELECT attendance_my_sites() AS r`);
  }

  clockIn(raw: unknown): Promise<Json> {
    const b = parse(clockIn, raw);
    return this.run<Json>(Prisma.sql`SELECT attendance_clock_in(${b.site_id ?? null}::uuid, ${b.latitude}::numeric, ${b.longitude}::numeric, ${b.accuracy_m}::numeric, ${b.reason ?? null}::text, ${b.captured_at ?? null}::timestamptz, ${b.client_action_id ?? null}::text) AS r`);
  }

  clockOut(raw: unknown): Promise<Json> {
    const b = parse(position, raw);
    return this.run<Json>(Prisma.sql`SELECT attendance_clock_out(${b.latitude}::numeric, ${b.longitude}::numeric, ${b.accuracy_m}::numeric, ${b.reason ?? null}::text, ${b.captured_at ?? null}::timestamptz, ${b.client_action_id ?? null}::text) AS r`);
  }

  config(): Promise<Json> {
    return this.run<Json>(Prisma.sql`SELECT attendance_config_get() AS r`);
  }

  saveConfig(version: number | null, raw: unknown): Promise<Json> {
    const { reason, ...cfg } = parse(attendanceConfigSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT attendance_config_set(${JSON.stringify(cfg)}::jsonb, ${version}::integer, ${reason}::text) AS r`);
  }

  approvals(status: unknown, from: unknown, to: unknown): Promise<Json> {
    const st = status === undefined || status === '' ? 'pending' : parse(statusSchema, status);
    const f = from === undefined || from === '' ? null : parse(dateSchema, from);
    const t = to === undefined || to === '' ? null : parse(dateSchema, to);
    return this.run<Json>(Prisma.sql`SELECT attendance_approvals(${st}::text, ${f}::date, ${t}::date) AS r`);
  }

  decideMany(raw: unknown): Promise<Json> {
    const b = parse(decideManySchema, raw);
    return this.run<Json>(Prisma.sql`SELECT attendance_decide_many(${b.ids}::uuid[], ${b.approve}::boolean, ${b.note}::text) AS r`);
  }

  decide(id: string, raw: unknown): Promise<Json> {
    const b = parse(decideSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT attendance_decide(${id}::uuid, ${b.approve}::boolean, ${b.note}::text) AS r`);
  }

  adjust(id: string, raw: unknown): Promise<Json> {
    const b = parse(adjustSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT attendance_adjust(${id}::uuid, ${b.in_at ?? null}::timestamptz, ${b.out_at ?? null}::timestamptz, ${b.reason}::text) AS r`);
  }

  daily(date: unknown, site: unknown): Promise<Json> {
    const d = parse(dateSchema, date);
    const s = site === undefined || site === '' ? null : parse(z.string().uuid(), site);
    return this.run<Json>(Prisma.sql`SELECT attendance_daily(${d}::date, ${s}::uuid) AS r`);
  }

  holidays(year: unknown): Promise<Json> {
    return this.run<Json>(Prisma.sql`SELECT attendance_holidays(${Number(parse(yearSchema, year))}::integer) AS r`);
  }

  exceptions(from: unknown, to: unknown): Promise<Json> {
    return this.run<Json>(Prisma.sql`SELECT attendance_exceptions(${parse(dateSchema, from)}::date, ${parse(dateSchema, to)}::date) AS r`);
  }

  payroll(month: unknown): Promise<Json> {
    return this.run<Json>(Prisma.sql`SELECT attendance_payroll(${parse(monthSchema, month)}::text) AS r`);
  }

  /** One central register, two perspectives (12638): PMO sees all it is allowed, a project only its own. */
  register(perspective: unknown, projectId: unknown, from: unknown, to: unknown, search: unknown): Promise<Json> {
    const p = perspective === undefined || perspective === '' ? 'pmo' : parse(perspectiveSchema, perspective);
    const pid = projectId === undefined || projectId === '' ? null : parse(z.string().uuid(), projectId);
    const f = from === undefined || from === '' ? null : parse(dateSchema, from);
    const t = to === undefined || to === '' ? null : parse(dateSchema, to);
    const q = search === undefined || search === '' ? null : parse(z.string().trim().min(1).max(120), search);
    return this.run<Json>(Prisma.sql`SELECT attendance_pmo_register(${p}::text, ${pid}::uuid, ${f}::date, ${t}::date, ${q}::text) AS r`);
  }

  linkageSet(raw: unknown): Promise<Json> {
    const b = parse(linkageSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT attendance_pmo_linkage_set(${b.kind}::text, ${b.id}::uuid, ${b.project_id ?? null}::uuid, ${b.plan_item_id ?? null}::uuid, ${b.pmo_request_ref ?? null}::text, ${b.responsible_id ?? null}::uuid, ${b.due_date ?? null}::date) AS r`);
  }

  async payrollCsv(month: unknown): Promise<string> {
    const p = await this.payroll(month);
    return payrollCsv((p.rows ?? []) as PayrollRow[]);
  }
}
