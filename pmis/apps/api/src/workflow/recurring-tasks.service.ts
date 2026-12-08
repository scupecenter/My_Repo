import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const reason = z.string().trim().min(3).max(500);
const isoDow = z.number().int().min(1).max(7);
const saveSchema = z.object({
  task_id: z.string().uuid(),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  interval: z.number().int().min(1).max(30),
  weekdays: z.array(isoDow).max(7).optional(),
  day_of_month: z.number().int().min(1).max(31).optional(),
  next_run_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'A date (YYYY-MM-DD).'),
  active: z.boolean(),
  reason,
}).strict();
const deleteSchema = z.object({ reason }).strict();

/**
 * FT-04 (migration 4265): recurring tasks. One rule per workflow task: on its schedule (daily / weekly / monthly)
 * the hourly tick resets a finished task (approved, skipped or n/a) to open with its dates shifted forward and its
 * checklist unticked, and advances the rule to its next run. A task still open is never reset: the tick leaves it
 * alone and fires the hour it finishes. The rule shape is the PM schedule's (a recurrence + a next due date); the
 * difference is the timer — PM schedules still create drafts only when a person presses the button. No automation
 * builder lives here (that stays under I-1); this is only the user-facing recurring-task feature. A task instance
 * cannot be duplicated for the same site (task_instances is unique on site + task definition), so the reset is the
 * shape, not a copy.
 */
@Injectable()
export class RecurringTasksService {
  constructor(private readonly db: DbService) {}

  /** GET /recurring-tasks: the caller's rules (region scope follows the sites view scope). */
  async list() {
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT recurring_tasks_list() AS j`;
    return r[0]!.j;
  }

  /** POST /recurring-tasks (no id) or PUT /recurring-tasks/:id: create or save a rule. */
  async save(id: string | undefined, ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const b = parse(saveSchema, raw);
    if (id !== undefined && !/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    if (b.frequency === 'weekly' && !b.weekdays) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/weekdays', code: 'invalid', message: 'Weekly needs at least one weekday.' }] });
    if (b.frequency === 'monthly' && b.day_of_month === undefined) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/day_of_month', code: 'invalid', message: 'Monthly needs a day of the month.' }] });
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT recurring_task_save(${id ?? null}::uuid, ${b.task_id}::uuid, ${b.frequency}::text, ${b.interval}::int,
        ${b.weekdays ?? null}::int[], ${b.day_of_month ?? null}::int, ${b.next_run_at}::date, ${b.active}::boolean,
        ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }

  /** DELETE /recurring-tasks/:id: removes the rule (the task itself is untouched). */
  async remove(id: string, raw: unknown) {
    const b = parse(deleteSchema, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT recurring_task_delete(${id}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /recurring-tasks/:id/run: resets the task now (409 while it is still open). */
  async run(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT recurring_task_run(${id}::uuid) AS j`);
    return r[0]!.j;
  }
}
