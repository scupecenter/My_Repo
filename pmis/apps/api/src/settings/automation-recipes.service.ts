import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * I-1 automation recipes (migration 4240, contract 0.15.4240). A recipe is a trigger (record created / updated, field changed, status
 * entered, scheduled) plus actions. assign, set_field and notify execute on the save; set_status, comment, create_task, create_record
 * and webhook are validated and stored, and execute in phase 2 (the plan doc). The database owns the rules, the dry run, the runs journal
 * and the audit; this service shapes the calls.
 */
const actionSchema = z.object({}).passthrough();
const recipeSchema = z.object({
  name: z.string().trim().min(1).max(120),
  register_key: z.string().max(80),
  trigger_event: z.enum(['record_created', 'record_updated', 'field_changed', 'status_entered', 'scheduled']),
  trigger_field: z.string().max(40).optional().nullable(),
  trigger_value: z.string().max(40).optional().nullable(),
  schedule_every_hours: z.number().int().min(1).max(720).optional().nullable(),
  trigger_filter: z.object({}).passthrough().optional(),
  actions: z.array(actionSchema).min(1).max(10),
  enabled: z.boolean().optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

@Injectable()
export class AutomationRecipesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin manages the automation recipes.' });
  }

  async get(): Promise<unknown> {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_recipes_json() AS j`))[0]!.j;
  }

  async save(id: string | null, raw: unknown): Promise<{ id: string }> {
    await this.requireAdmin();
    if (id !== null && !uuidSchema.safeParse(id).success) throw problems.notFound('There is no such recipe.');
    const b = parse(recipeSchema, raw);
    const { reason, ...recipe } = b;
    return (await this.db.tx.$queryRaw<{ j: { id: string } }[]>(Prisma.sql`
      SELECT automation_recipe_save(${id}::uuid, ${JSON.stringify(recipe)}::jsonb, ${reason}::text, ${b.enabled ?? null}::boolean) AS j`))[0]!.j;
  }

  /** The dry run: what a recipe would fire on now. Writes nothing. */
  async preview(id: string): Promise<unknown> {
    await this.requireAdmin();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound('There is no such recipe.');
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_recipe_preview(${id}::uuid) AS j`))[0]!.j;
  }

  async runs(recipeId: string | null): Promise<{ items: unknown[] }> {
    await this.requireAdmin();
    if (recipeId !== null && !uuidSchema.safeParse(recipeId).success) throw problems.notFound('There is no such recipe.');
    return { items: (await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`SELECT automation_recipe_runs_json(${recipeId}::uuid) AS j`))[0]!.j };
  }
}
