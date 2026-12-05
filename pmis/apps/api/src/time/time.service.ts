import { Injectable, StreamableFile } from '@nestjs/common';
import { z } from 'zod';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const entrySchema = z.object({ task_id: uuidSchema, day, minutes: z.number().int().min(0).max(1440), note: z.string().max(200).optional(), billable: z.boolean().optional() }).strict();
const submitSchema = z.object({ week_start: day }).strict();
const decideSchema = z.object({ person_id: uuidSchema, week_start: day, approve: z.boolean(), note: z.string().max(500).optional() }).strict();
const loadSchema = z.object({ from: day, to: day, region_id: z.coerce.number().int().optional() }).strict();

/** 0.15.1520 (item 5): one CSV cell; a leading formula character is neutralised, commas, quotes and line breaks are quoted (the pattern of the other exporters). */
function csvCell(v: string | null | undefined): string {
  let s = v ?? '';
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[,"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const timerStartSchema = z.object({ task_id: uuidSchema, note: z.string().max(200).optional() }).strict();

interface EntryRow { task_id: string; day: string; minutes: number; note: string | null; billable: boolean }
interface TaskRow { id: string; code: string; title: string }

/**
 * Time tracking (contract 0.15.1452, migration 1452, ENG-12): the weekly timesheet. The database doors (time_entry_set, time_week_submit, time_week_decide)
 * check the setting, the actor, the task scope, the daily maximum, the note rule and the week lock; this service validates the shape and reads.
 * Reading follows RLS: a person reads their own rows; the team view needs the grant time.view.
 */
@Injectable()
export class TimeService {
  constructor(private readonly db: DbService) {}

  private async me(): Promise<string> {
    const r = await this.db.tx.$queryRaw<{ id: string | null }[]>`SELECT public.app_actor()::text AS id`;
    const id = r[0]?.id;
    if (!id) throw problems.unauthenticated();
    return id;
  }

  private async on(): Promise<void> {
    const r = await this.db.tx.$queryRaw<{ on: boolean }[]>`SELECT (public.time_cfg() ->> 'enabled')::boolean AS "on"`;
    if (!r[0]?.on) throw problems.notFound('Time tracking is switched off.');
  }

  async week(rawStart: string) {
    await this.on();
    const start = parse(day, rawStart), me = await this.me();
    const entries = await this.db.tx.$queryRaw<EntryRow[]>`
      SELECT task_id::text AS task_id, to_char(day, 'YYYY-MM-DD') AS day, minutes, note, billable FROM time_entries
      WHERE person_id = ${me}::uuid AND day >= ${start}::date AND day < ${start}::date + 7 ORDER BY day`;
    const tasks = await this.db.tx.$queryRaw<TaskRow[]>`
      SELECT DISTINCT ti.id::text AS id, s.site_code || '-' || td.code AS code, td.name_en AS title
      FROM task_instances ti JOIN task_definitions td ON td.id = ti.task_def_id JOIN sites s ON s.id = ti.site_id
      WHERE ti.ball_in_court_user_id = ${me}::uuid OR ti.id IN (SELECT task_id FROM time_entries WHERE person_id = ${me}::uuid AND day >= ${start}::date AND day < ${start}::date + 7)
      ORDER BY 2 LIMIT 200`;
    const w = await this.db.tx.$queryRaw<{ state: string; note: string | null }[]>`SELECT state, note FROM timesheet_weeks WHERE person_id = ${me}::uuid AND week_start = ${start}::date`;
    const tr = await this.db.tx.$queryRaw<{ task_id: string; started_at: string }[]>`SELECT task_id::text AS task_id, started_at FROM time_entries WHERE person_id = ${me}::uuid AND running`;
    const days = await this.dayMarks(start, me);
    return { week_start: start, state: w[0]?.state ?? 'open', note: w[0]?.note ?? null, tasks, entries, days, timer: tr[0] ?? null };
  }

  /**
   * 0.15.1520 (item 7): the mark of each day of the week — weekend of the default calendar, a confirmed holiday, and the caller's own recorded leave
   * (absences carry no approval state of their own: a recorded absence is the leave). A marked day counts as zero hours; the page warns about it and no entry is needed.
   */
  private async dayMarks(start: string, me: string) {
    const we = await this.db.tx.$queryRaw<{ d: number }[]>`SELECT unnest(public.cal_weekend()) AS d`;
    const weekend = new Set(we.map((x) => x.d));
    const hols = await this.db.tx.$queryRaw<{ day: string; name: string; name_ar: string | null }[]>`
      SELECT to_char(date, 'YYYY-MM-DD') AS day, name, name_ar FROM public.holidays
      WHERE calendar_id = public.cal_default() AND date >= ${start}::date AND date < ${start}::date + 7 AND tentative = false`;
    const leaves = await this.db.tx.$queryRaw<{ kind: string; from_date: string; to_date: string }[]>`
      SELECT kind, to_char(from_date, 'YYYY-MM-DD') AS from_date, to_char(to_date, 'YYYY-MM-DD') AS to_date
      FROM public.rsn_visible_absences() WHERE user_id = ${me}::uuid AND from_date < ${start}::date + 7 AND to_date >= ${start}::date`;
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000);
      const iso = d.toISOString().slice(0, 10);
      const hol = hols.find((h) => h.day === iso) ?? null;
      const leave = leaves.find((l) => l.from_date <= iso && l.to_date >= iso)?.kind ?? null;
      return { day: iso, weekend: weekend.has(d.getUTCDay()), holiday: hol ? { name: hol.name, name_ar: hol.name_ar } : null, leave };
    });
  }

  async setEntry(raw: unknown) {
    const b = parse(entrySchema, raw);
    await this.db.tx.$executeRaw`SELECT time_entry_set(${b.task_id}::uuid, ${b.day}::date, ${b.minutes}::int, ${b.note ?? null}::text, ${b.billable ?? false}::boolean)`;
    return { task_id: b.task_id, day: b.day, minutes: b.minutes, note: b.note?.trim() || null, billable: b.billable ?? false };
  }

  async timerStart(raw: unknown) {
    const b = parse(timerStartSchema, raw);
    const r = await this.db.tx.$queryRaw<{ id: string }[]>`SELECT public.time_timer_start(${b.task_id}::uuid, ${b.note ?? null}::text)::text AS id`;
    return { id: r[0]?.id };
  }

  async timerStop() {
    await this.db.tx.$executeRaw`SELECT public.time_timer_stop()`;
    return { stopped: true };
  }

  async submit(raw: unknown) {
    const b = parse(submitSchema, raw);
    await this.db.tx.$executeRaw`SELECT time_week_submit(${b.week_start}::date)`;
    return this.week(b.week_start);
  }

  async decide(raw: unknown) {
    const b = parse(decideSchema, raw);
    await this.db.tx.$executeRaw`SELECT time_week_decide(${b.person_id}::uuid, ${b.week_start}::date, ${b.approve}::boolean, ${b.note ?? null}::text)`;
    return { person_id: b.person_id, week_start: b.week_start, state: b.approve ? 'approved' : 'returned' };
  }

  /** 0.15.1520 (item 2): logged minutes per person in a period, for the Workload and Absence pages. RLS decides the rows (own, or the time.view grant regions). */
  async load(raw: unknown) {
    await this.on();
    const q = parse(loadSchema, raw);
    if (q.to < q.from) throw problems.validation([{ path: '/from', code: 'invalid_range', message: 'The period starts after it ends.' }]);
    const rows = await this.db.tx.$queryRaw<{ person_id: string; display_name: string; minutes: number }[]>`
      SELECT e.person_id::text AS person_id, u.display_name, sum(e.minutes)::int AS minutes
      FROM time_entries e JOIN users u ON u.id = e.person_id
      WHERE e.day >= ${q.from}::date AND e.day <= ${q.to}::date AND (${q.region_id ?? null}::int IS NULL OR e.region_id = ${q.region_id ?? null}::int)
      GROUP BY e.person_id, u.display_name ORDER BY u.display_name LIMIT 500`;
    return { from: q.from, to: q.to, items: rows };
  }

  /** 0.15.1520 (item 3): the logged minutes of one task (the visible total under RLS, the caller's own, and the caller's recent entries) for the task drawer. */
  async task(rawId: string) {
    await this.on();
    const id = parse(uuidSchema, rawId);
    const me = await this.me();
    const t = await this.db.tx.$queryRaw<{ total: number; mine: number }[]>`
      SELECT coalesce(sum(minutes), 0)::int AS total, coalesce(sum(minutes) FILTER (WHERE person_id = ${me}::uuid), 0)::int AS mine
      FROM time_entries WHERE task_id = ${id}::uuid`;
    const entries = await this.db.tx.$queryRaw<EntryRow[]>`
      SELECT task_id::text AS task_id, to_char(day, 'YYYY-MM-DD') AS day, minutes, note, billable FROM time_entries
      WHERE task_id = ${id}::uuid AND person_id = ${me}::uuid ORDER BY day DESC LIMIT 20`;
    return { task_id: id, total_minutes: t[0]?.total ?? 0, my_minutes: t[0]?.mine ?? 0, entries };
  }

  /** 0.15.1520 (item 4): the dashboard hours card — the caller's own current week. `enabled: false` (never an error) while time tracking is off. */
  async card() {
    const r = await this.db.tx.$queryRaw<{ on: boolean; ws: string }[]>`SELECT (public.time_cfg() ->> 'enabled')::boolean AS "on", public.time_cfg() ->> 'week_start' AS ws`;
    if (!r[0]?.on) return { enabled: false };
    const me = await this.me();
    const w = await this.db.tx.$queryRaw<{ start: string }[]>`SELECT to_char(public.time_week_of(public.cal_today(), ${r[0].ws ?? 'sat'}), 'YYYY-MM-DD') AS start`;
    const start = w[0]?.start;
    const days = await this.db.tx.$queryRaw<{ day: string; minutes: number }[]>`
      SELECT to_char(day, 'YYYY-MM-DD') AS day, sum(minutes)::int AS minutes FROM time_entries
      WHERE person_id = ${me}::uuid AND day >= ${start}::date AND day < ${start}::date + 7 GROUP BY day ORDER BY day`;
    return { enabled: true, week_start: start, days, total_minutes: days.reduce((a, x) => a + x.minutes, 0) };
  }

  /** 0.15.1520 (item 5): the caller's own week as a CSV file (the shared export path honours the download lock; every export is audited). */
  async exportWeek(rawStart: string): Promise<{ file: StreamableFile; name: string }> {
    await this.on();
    const start = parse(day, rawStart), me = await this.me();
    const rows = await this.db.tx.$queryRaw<{ code: string; title: string; day: string; minutes: number; note: string | null; billable: boolean }[]>`
      SELECT s.site_code || '-' || td.code AS code, td.name_en AS title, to_char(e.day, 'YYYY-MM-DD') AS day, e.minutes, e.note, e.billable
      FROM time_entries e JOIN task_instances ti ON ti.id = e.task_id JOIN task_definitions td ON td.id = ti.task_def_id JOIN sites s ON s.id = ti.site_id
      WHERE e.person_id = ${me}::uuid AND e.day >= ${start}::date AND e.day < ${start}::date + 7 ORDER BY e.day, 1`;
    const lines = [
      ['task', 'task_name', 'day', 'hours', 'minutes', 'note', 'billable'],
      ...rows.map((r) => [r.code, r.title, r.day, (r.minutes / 60).toFixed(2), String(r.minutes), r.note ?? '', r.billable ? 'yes' : 'no']),
    ];
    const csv = '﻿' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
    await this.db.tx.$queryRaw`SELECT log_audit_write('time_week_exported', 'timesheet_week', ${start}::text, NULL, ${JSON.stringify({ person_id: me, rows: rows.length })}::jsonb, NULL)`;
    return { file: new StreamableFile(Buffer.from(csv, 'utf8')), name: `timesheet-${start}.csv` };
  }

  /**
   * 0.15.1520 (item 8): suggested rows for the week, never written — tasks the caller touched this week (acted at a level) and the planned work of the
   * week (the same signal the Daily Plan lists: the tasks with a planned or actual date on a day of the week and the ball on the caller).
   */
  async suggestions(rawStart: string) {
    await this.on();
    const start = parse(day, rawStart), me = await this.me();
    const rows = await this.db.tx.$queryRaw<{ id: string; code: string; title: string; reasons: string[] }[]>`
      WITH acted AS (
        SELECT DISTINCT a.task_id AS id FROM task_level_actors a
        WHERE a.user_id = ${me}::uuid AND (a.acted_at AT TIME ZONE 'Africa/Tripoli')::date >= ${start}::date AND (a.acted_at AT TIME ZONE 'Africa/Tripoli')::date < ${start}::date + 7
      ), planned AS (
        SELECT ti.id FROM task_instances ti
        WHERE ti.ball_in_court_user_id = ${me}::uuid AND (
          (ti.planned_date >= ${start}::date AND ti.planned_date < ${start}::date + 7) OR
          (ti.planned_start >= ${start}::date AND ti.planned_start < ${start}::date + 7) OR
          (ti.actual_start >= ${start}::date AND ti.actual_start < ${start}::date + 7) OR
          (ti.actual_date >= ${start}::date AND ti.actual_date < ${start}::date + 7))
      )
      SELECT ti.id::text AS id, s.site_code || '-' || td.code AS code, td.name_en AS title,
             ARRAY(SELECT DISTINCT r FROM (VALUES (CASE WHEN a.id IS NOT NULL THEN 'touched' END), (CASE WHEN p.id IS NOT NULL THEN 'planned' END)) v(r) WHERE r IS NOT NULL) AS reasons
      FROM task_instances ti
      JOIN task_definitions td ON td.id = ti.task_def_id JOIN sites s ON s.id = ti.site_id
      LEFT JOIN acted a ON a.id = ti.id LEFT JOIN planned p ON p.id = ti.id
      WHERE a.id IS NOT NULL OR p.id IS NOT NULL
      ORDER BY 2 LIMIT 50`;
    return { week_start: start, items: rows };
  }

  /** The submitted weeks the caller may see as a team viewer (time.view) or as the person; RLS decides the rows. */
  async team() {
    await this.on();
    const rows = await this.db.tx.$queryRaw<{ person_id: string; display_name: string; week_start: string; state: string; minutes: number }[]>`
      SELECT w.person_id::text AS person_id, u.display_name, to_char(w.week_start, 'YYYY-MM-DD') AS week_start, w.state,
             coalesce((SELECT sum(minutes) FROM time_entries e WHERE e.person_id = w.person_id AND e.day >= w.week_start AND e.day < w.week_start + 7), 0)::int AS minutes
      FROM timesheet_weeks w JOIN users u ON u.id = w.person_id
      WHERE w.person_id <> public.app_actor() ORDER BY w.submitted_at DESC LIMIT 200`;
    return { items: rows };
  }
}
