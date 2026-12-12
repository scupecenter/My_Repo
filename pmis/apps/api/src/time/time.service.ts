import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const entrySchema = z.object({ task_id: uuidSchema, day, minutes: z.number().int().min(0).max(1440), note: z.string().max(200).optional(), billable: z.boolean().optional() }).strict();
const submitSchema = z.object({ week_start: day }).strict();
const decideSchema = z.object({ person_id: uuidSchema, week_start: day, approve: z.boolean(), note: z.string().max(500).optional() }).strict();
const timerStartSchema = z.object({ task_id: uuidSchema, note: z.string().max(200).optional() }).strict();
const updateSchema = z.object({ minutes: z.number().int().min(1).max(1440), note: z.string().max(200).optional() }).strict();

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
    return { week_start: start, state: w[0]?.state ?? 'open', note: w[0]?.note ?? null, tasks, entries, timer: tr[0] ?? null };
  }

  async setEntry(raw: unknown) {
    const b = parse(entrySchema, raw);
    await this.db.tx.$executeRaw`SELECT time_entry_set(${b.task_id}::uuid, ${b.day}::date, ${b.minutes}::int, ${b.note ?? null}::text, ${b.billable ?? false}::boolean)`;
    return { task_id: b.task_id, day: b.day, minutes: b.minutes, note: b.note?.trim() || null, billable: b.billable ?? false };
  }

  /** Edit one entry by id (migration 8310): the door time_update enforces the setting, the owner, the week lock, the edit window, the note rule and the day caps, and audits. */
  async updateEntry(rawId: string, raw: unknown) {
    const id = parse(uuidSchema, rawId);
    const b = parse(updateSchema, raw);
    await this.db.tx.$executeRaw`SELECT public.time_update(${id}::uuid, ${b.minutes}::int, ${b.note ?? null}::text)`;
    const r = await this.db.tx.$queryRaw<{ task_id: string; day: string; minutes: number; note: string | null; billable: boolean }[]>`
      SELECT task_id::text AS task_id, to_char(day, 'YYYY-MM-DD') AS day, minutes, note, billable FROM time_entries WHERE id = ${id}::uuid`;
    return { id, ...r[0] };
  }

  /** Void one entry by id (migration 8310): the door time_void applies the same guards and keeps the removed row in the audit. */
  async voidEntry(rawId: string) {
    const id = parse(uuidSchema, rawId);
    await this.db.tx.$executeRaw`SELECT public.time_void(${id}::uuid)`;
    return { id, voided: true };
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
