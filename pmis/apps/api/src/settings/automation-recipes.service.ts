import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * I-1 automation recipes (migration 4240, contract 0.15.4240; gaps in migration 4280, contract 0.15.4280). A recipe is a trigger
 * (record created / updated, field changed, status entered, scheduled, date reached, record idle, weekly status missing) plus actions.
 * assign, set_field, notify, propose_link_copy, create_pm_draft (job only) and comment execute; set_status, create_task and webhook are
 * validated and stored, and execute in phase 2 (the plan doc). The database owns the rules, the dry run, the runs journal and the audit;
 * this service shapes the calls. The ready-made recipes of the template library live here (closed list, like the alert-rule templates):
 * a template only fills the recipe form, the admin reviews it and saves it through the same call.
 */
const actionSchema = z.object({}).passthrough();
const recipeSchema = z.object({
  name: z.string().trim().min(1).max(120),
  register_key: z.string().max(80),
  trigger_event: z.enum(['record_created', 'record_updated', 'field_changed', 'status_entered', 'scheduled', 'date_reached', 'record_idle', 'weekly_status_missing']),
  trigger_field: z.string().max(40).optional().nullable(),
  trigger_value: z.string().max(40).optional().nullable(),
  schedule_every_hours: z.number().int().min(1).max(720).optional().nullable(),
  trigger_days: z.number().int().min(0).max(3650).optional().nullable(),
  trigger_direction: z.enum(['before', 'after']).optional().nullable(),
  trigger_conditions: z.object({}).passthrough().optional().nullable(),
  trigger_filter: z.object({}).passthrough().optional(),
  actions: z.array(actionSchema).min(1).max(10),
  enabled: z.boolean().optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/** 4280 (I-1 gaps): the ready-made recipes of the template library. `register_key`, `trigger_field` and the link trigger / PM schedule are picked in the form. */
const RECIPE_TEMPLATES = [
  {
    id: 'late-approval', name_en: 'Late approval reminder', name_ar: 'تذكير بالاعتماد المتأخر',
    trigger_event: 'record_idle', trigger_value: 'in_approval', trigger_days: 5,
    actions: [{ kind: 'notify', target: 'ball_in_court', title_en: 'Approval waiting {{days}} business days: {{record}}', title_ar: 'الاعتماد منتظر منذ {{days}} أيام عمل: {{record}}', body_en: '{{record}} has been {{state}} for at least {{days}} business days.', body_ar: '{{record}} في حالة {{state}} منذ {{days}} أيام عمل على الأقل.' }],
  },
  {
    id: 'idle-record', name_en: 'Idle record reminder', name_ar: 'تذكير بسجل بلا حركة',
    trigger_event: 'record_idle', trigger_value: 'entry', trigger_days: 10,
    actions: [{ kind: 'notify', target: 'entry_holders', title_en: 'Record idle for {{days}} business days: {{record}}', title_ar: 'سجل بلا حركة منذ {{days}} أيام عمل: {{record}}', body_en: '{{record}} has been {{state}} for at least {{days}} business days.', body_ar: '{{record}} في حالة {{state}} منذ {{days}} أيام عمل على الأقل.' }],
  },
  {
    id: 'date-approaching', name_en: 'Date approaching reminder', name_ar: 'تذكير باقتراب موعد',
    trigger_event: 'date_reached', trigger_direction: 'before', trigger_days: 7,
    actions: [{ kind: 'notify', target: 'entry_holders', title_en: '{{field}} of {{record}} is due in {{days}} days', title_ar: 'موعد {{field}} للسجل {{record}} بعد {{days}} أيام', body_en: 'The {{field}} of {{record}} falls in {{days}} days.', body_ar: 'موعد {{field}} للسجل {{record}} بعد {{days}} أيام.' }],
  },
  {
    id: 'weekly-status', name_en: 'Weekly status missing', name_ar: 'التحديث الأسبوعي غير مسلّم',
    trigger_event: 'weekly_status_missing',
    actions: [{ kind: 'notify', target: 'system_admin', title_en: 'Weekly status missing: {{region}}', title_ar: 'التحديث الأسبوعي غير مسلّم: {{region}}', body_en: 'No weekly status update for {{region}} for the week of {{week}}.', body_ar: 'لا يوجد تحديث أسبوعي للمنطقة {{region}} لأسبوع {{week}}.' }],
  },
  {
    id: 'link-copy', name_en: 'Suggest a field copy to a linked record', name_ar: 'اقتراح نسخ حقل إلى سجل مرتبط',
    trigger_event: 'record_updated',
    actions: [{ kind: 'propose_link_copy', link_trigger_id: null }],
  },
  {
    id: 'pm-draft', name_en: 'Create a PM draft from a schedule', name_ar: 'إنشاء مسودة صيانة من جدول',
    trigger_event: 'scheduled', schedule_every_hours: 168,
    actions: [{ kind: 'create_pm_draft', schedule_id: null }],
  },
] as const;

@Injectable()
export class AutomationRecipesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin manages the automation recipes.' });
  }

  async get(): Promise<unknown> {
    await this.requireAdmin();
    const j = (await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT automation_recipes_json() AS j`))[0]!.j;
    return { ...j, templates: RECIPE_TEMPLATES };
  }

  /** The unified Automations list: recipes + alert rules + link triggers (4280). System Admin. */
  async overview(): Promise<unknown> {
    await this.requireAdmin();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_overview_json() AS j`))[0]!.j;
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
