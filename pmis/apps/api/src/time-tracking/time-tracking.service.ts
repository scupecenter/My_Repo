import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const NOTE = z.string().trim().max(200).default('');
const startBody = z.object({ task_id: uuidSchema, work_date: DATE, note: NOTE }).strict();
const stopBody = z.object({ note: NOTE }).strict();
const addBody = z.object({ task_id: uuidSchema, work_date: DATE, minutes: z.number().int().min(1).max(1440), note: NOTE }).strict();
const patchBody = z.object({ minutes: z.number().int().min(1).max(1440), note: NOTE }).strict();
const settingsBody = z.object({
  enabled: z.boolean(),
  edit_days: z.number().int().min(1).max(90),
  max_day_minutes: z.number().int().min(60).max(1440),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface TimeEntryDto {
  id: string;
  task_id: string;
  work_date: string;
  started_at: string | null;
  ended_at: string | null;
  minutes: number | null;
  note: string;
  source: 'timer' | 'manual';
  running: boolean;
}

export interface TimeTrackingSettingsDto {
  enabled: boolean;
  edit_days: number;
  max_day_minutes: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Time tracking (migration 0830, N-056): a timer on a task and a weekly timesheet. Everything is the caller's own: the database returns only the caller's entries, and
 * nobody reads another person's time. The task must be visible to the caller (region security applies to the lookup). A System Admin turns it on in Settings (reason,
 * step-up, If-Match, audited). Entries are hidden, never deleted.
 */
@Injectable()
export class TimeTrackingService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private async requireVisibleTask(taskId: string): Promise<void> {
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM task_instances WHERE id = ${taskId}::uuid`);
    if (rows.length === 0) throw problems.notFound();
  }

  settings(): Promise<TimeTrackingSettingsDto> {
    return this.run(Prisma.sql`SELECT time_tracking_state() AS r`);
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<TimeTrackingSettingsDto> {
    const b = parse(settingsBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.run(Prisma.sql`SELECT admin_set_time_tracking(${b.enabled}::boolean, ${b.edit_days}::int, ${b.max_day_minutes}::int, ${b.reason}::text, ${etag}::int) AS r`);
  }

  async list(q: Record<string, unknown>): Promise<{ items: TimeEntryDto[] }> {
    const from = parse(DATE, oneParam(q, 'from')), to = parse(DATE, oneParam(q, 'to'));
    return { items: await this.run<TimeEntryDto[]>(Prisma.sql`SELECT time_list(${from}::date, ${to}::date) AS r`) };
  }

  async start(raw: unknown): Promise<TimeEntryDto> {
    const b = parse(startBody, raw);
    await this.requireVisibleTask(b.task_id);
    return this.run(Prisma.sql`SELECT time_start(${b.task_id}::uuid, ${b.work_date}::date, ${b.note}::text) AS r`);
  }

  stop(raw: unknown): Promise<TimeEntryDto> {
    const b = parse(stopBody, raw);
    return this.run(Prisma.sql`SELECT time_stop(${b.note}::text) AS r`);
  }

  async add(raw: unknown): Promise<TimeEntryDto> {
    const b = parse(addBody, raw);
    await this.requireVisibleTask(b.task_id);
    return this.run(Prisma.sql`SELECT time_add(${b.task_id}::uuid, ${b.work_date}::date, ${b.minutes}::int, ${b.note}::text) AS r`);
  }

  update(id: string, raw: unknown): Promise<TimeEntryDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(patchBody, raw);
    return this.run(Prisma.sql`SELECT time_update(${id}::uuid, ${b.minutes}::int, ${b.note}::text) AS r`);
  }

  void(id: string): Promise<TimeEntryDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.run(Prisma.sql`SELECT time_void(${id}::uuid) AS r`);
  }
}
