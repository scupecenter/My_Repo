import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * TRG-PROP-3 (migration 4088, contract 0.15.4088). A task completed or overdue opens work: an in-app notice (the ball-in-court holder or the System Admins)
 * or a draft in a register (never submitted or approved by the system). One fire per rule and task ever, a daily cap per rule, every rule off by default,
 * a dry run that writes nothing, a reason and an audit row on every change and on every fire. The database owns the rules and the firing; this service shapes
 * the calls.
 */
const saveSchema = z.object({
  event_kind: z.enum(['task_completed', 'task_overdue']),
  action_kind: z.enum(['notify', 'open_draft']),
  task_def_id: z.string().uuid().nullish(),
  target_register: z.string().max(80).nullish(),
  record_type: z.string().max(80).optional(),
  map: z.array(z.object({ from: z.string().max(40), to: z.string().max(40) }).strict()).max(20).optional(),
  audience: z.enum(['ball_in_court', 'system_admin']).optional(),
  message: z.string().max(500).optional(),
  daily_cap: z.number().int().min(1).max(500).optional(),
  enabled: z.boolean().optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

@Injectable()
export class TaskTriggerRulesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin manages the task trigger rules.' });
  }

  async get(): Promise<unknown> {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT task_trigger_rules_json() AS j`))[0]!.j;
  }

  async save(id: string | null, raw: unknown): Promise<{ id: string }> {
    await this.requireAdmin();
    if (id !== null && !uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(saveSchema, raw);
    return (await this.db.tx.$queryRaw<{ j: { id: string } }[]>(Prisma.sql`
      SELECT task_trigger_rule_save(${id}::uuid, ${b.event_kind}::text, ${b.action_kind}::text, ${b.task_def_id ?? null}::uuid, ${b.target_register ?? null}::text,
        ${b.record_type ?? ''}::text, ${JSON.stringify(b.map ?? [])}::jsonb, ${b.audience ?? 'ball_in_court'}::text, ${b.message ?? ''}::text,
        ${b.daily_cap ?? null}::integer, ${b.enabled ?? null}::boolean, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** The dry run: which tasks would fire now. Writes nothing. */
  async preview(id: string): Promise<unknown> {
    await this.requireAdmin();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT task_trigger_preview(${id}::uuid) AS j`))[0]!.j;
  }
}
