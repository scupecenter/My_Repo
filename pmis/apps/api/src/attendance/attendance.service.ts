import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { payrollCsv, payrollFileName, type PayrollRow } from './attendance.csv';

type Json = Record<string, unknown>;

const position = z
  .object({
    site_id: z.string().uuid().optional(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy_m: z.number().min(0).max(100000),
  })
  .strict();
const clockIn = position.extend({ site_id: z.string().uuid() }).strict();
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
const configSchema = z
  .object({
    enabled: z.boolean().optional(),
    radius_m: z.number().int().min(5).max(5000).optional(),
    site_radius: z.record(z.string().uuid(), z.number().int().min(5).max(5000)).optional(),
    beyond_radius: z.enum(['refuse', 'mark_off_site']).optional(),
    off_site_approval: z.boolean().optional(),
    accuracy_floor_m: z.number().int().min(5).max(1000).optional(),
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
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const yearSchema = z.string().regex(/^(20\d{2}|2100)$/);
const monthSchema = z.string().regex(/^(20\d{2}|2100)-(0[1-9]|1[0-2])$/);
const siteCodeSchema = z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9._\/ -]+$/);
const csvOptSchema = z
  .object({ lang: z.enum(['en', 'ar']).default('en'), unit: z.enum(['hours', 'minutes']).default('hours'), totals: z.enum(['0', '1']).default('0') })
  .strict();

/** M4 Attendance (migration 2150, contract 0.15.2150). The database decides every rule (site access, radius, accuracy, one open punch); this only carries the call. */
@Injectable()
export class AttendanceService {
  constructor(private readonly db: DbService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/precondition_failed/.test(msg)) throw new ProblemException(412, 'precondition_failed', { detail: 'The settings changed since you read them. Reload and try again.' });
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  today(): Promise<Json> {
    return this.run<Json>(Prisma.sql`SELECT attendance_today() AS r`);
  }

  sites(): Promise<Json[]> {
    return this.run<Json[]>(Prisma.sql`SELECT attendance_my_sites() AS r`);
  }

  clockIn(raw: unknown): Promise<Json> {
    const b = parse(clockIn, raw);
    return this.run<Json>(Prisma.sql`SELECT attendance_clock_in(${b.site_id}::uuid, ${b.latitude}::numeric, ${b.longitude}::numeric, ${b.accuracy_m}::numeric) AS r`);
  }

  clockOut(raw: unknown): Promise<Json> {
    const b = parse(position, raw);
    return this.run<Json>(Prisma.sql`SELECT attendance_clock_out(${b.latitude}::numeric, ${b.longitude}::numeric, ${b.accuracy_m}::numeric) AS r`);
  }

  config(): Promise<Json> {
    return this.run<Json>(Prisma.sql`SELECT attendance_config_get() AS r`);
  }

  saveConfig(version: number | null, raw: unknown): Promise<Json> {
    const { reason, ...cfg } = parse(configSchema, raw);
    return this.run<Json>(Prisma.sql`SELECT attendance_config_set(${JSON.stringify(cfg)}::jsonb, ${version}::integer, ${reason}::text) AS r`);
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

  holidays(year: unknown): Promise<Json> {
    return this.run<Json>(Prisma.sql`SELECT attendance_holidays(${Number(parse(yearSchema, year))}::integer) AS r`);
  }

  exceptions(from: unknown, to: unknown): Promise<Json> {
    return this.run<Json>(Prisma.sql`SELECT attendance_exceptions(${parse(dateSchema, from)}::date, ${parse(dateSchema, to)}::date) AS r`);
  }

  payroll(month: unknown, siteCode?: unknown): Promise<Json> {
    const m = parse(monthSchema, month);
    const c = siteCode === undefined || siteCode === '' ? null : parse(siteCodeSchema, siteCode);
    return this.run<Json>(Prisma.sql`SELECT attendance_payroll(${m}::text, ${c}::text) AS r`);
  }

  /** The file and its name. lang, unit and totals are the M10 options; the defaults are the M4 file (English, hours, no totals row). */
  async payrollCsv(month: unknown, siteCode: unknown, opts: { lang?: unknown; unit?: unknown; totals?: unknown }): Promise<{ csv: string; name: string }> {
    const o = parse(csvOptSchema, { lang: opts.lang ?? undefined, unit: opts.unit ?? undefined, totals: opts.totals ?? undefined });
    const p = await this.payroll(month, siteCode);
    return { csv: payrollCsv((p.rows ?? []) as PayrollRow[], { lang: o.lang, unit: o.unit, totals: o.totals === '1' }), name: payrollFileName(String(p.month), (p.site_code as string | null) ?? null) };
  }
}
