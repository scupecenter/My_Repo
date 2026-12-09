import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

export interface TaskReminderDto {
  task_id: string; remind_at: string; note: string | null; sent_at: string | null; updated_at: string;
}

const setSchema = z.object({
  remind_at: z.string().datetime({ offset: true }),
  note: z.string().trim().min(1).max(500).nullish(),
}).strict();

interface Row { task_id: string; remind_at: Date; note: string | null; sent_at: Date | null; updated_at: Date }

/**
 * Personal task reminder (features review C7, contract 0.15.9581, migration 9581): one reminder per person per task. It is the
 * caller's alone — it changes nothing on the task and never blocks an approval. The hourly notification-policy tick turns a due
 * reminder into one in-app notice (kind task_reminder). The database doors (task_reminder_get / _set / _clear) hold the rules.
 */
@Injectable()
export class TaskReminderService {
  constructor(private readonly db: DbService) {}

  private dto(r: Row): TaskReminderDto {
    return { task_id: r.task_id, remind_at: r.remind_at.toISOString(), note: r.note, sent_at: r.sent_at?.toISOString() ?? null, updated_at: r.updated_at.toISOString() };
  }

  async get(rawTask: string): Promise<{ reminder: TaskReminderDto | null }> {
    const taskId = parse(uuidSchema, rawTask);
    const r = await this.db.tx.$queryRaw<{ j: Row | null }[]>`SELECT task_reminder_get(${taskId}::uuid) AS j`;
    return { reminder: r[0]?.j ? this.dto(r[0].j) : null };
  }

  async set(rawTask: string, raw: unknown): Promise<{ reminder: TaskReminderDto }> {
    const taskId = parse(uuidSchema, rawTask);
    const b = parse(setSchema, raw);
    const when = new Date(b.remind_at);
    if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) throw problems.validation([{ path: '/remind_at', code: 'not_future' }]);
    const r = await this.db.tx.$queryRaw<{ j: Row }[]>`SELECT task_reminder_set(${taskId}::uuid, ${when.toISOString()}::timestamptz, ${b.note ?? null}::text) AS j`;
    return { reminder: this.dto(r[0]!.j) };
  }

  async clear(rawTask: string): Promise<void> {
    const taskId = parse(uuidSchema, rawTask);
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT task_reminder_clear(${taskId}::uuid) AS ok`;
    if (r[0]?.ok !== true) throw problems.notFound('You have no reminder on this task.');
  }
}
