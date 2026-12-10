import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { TaskChecklistService } from '../workflow/task-checklist.service';
import { TaskDetailService, type TaskDetailDto } from '../workflow/task-detail.service';
import { WorkflowService } from '../workflow/workflow.service';

const CODE = z.string().regex(/^[A-Z0-9][A-Z0-9_-]{0,40}$/);
const saveSchema = z.object({ task_id: uuidSchema, name: z.string().trim().min(1).max(60) }).strict();
const applySchema = z.object({
  task_id: uuidSchema,
  include: z.object({ description: z.boolean().optional(), checklist: z.boolean().optional(), dates: z.boolean().optional() }).strict().optional(),
}).strict();

export interface TaskTemplateDto {
  id: string; task_code: string; name: string; description: Record<string, unknown>; checklist: string[]; planned_date: string | null; created_at: string;
}
export interface TaskTemplateApplyDto { task: TaskDetailDto; applied: { description: boolean; checklist: number; dates: boolean } }

/**
 * Reusable task templates (FT-21, migration 4261, contract 0.15.4261). The database returns only the caller's own. A template is a named snapshot
 * of one workflow task — its entry values (description), the labels of its checklist items and its planned date — and applying it writes only
 * through the existing task write paths (PATCH /tasks/:id for the values and the planned date, POST /tasks/:id/checklist for the items), so the
 * normal edit rights, state and validation still decide; a template widens nothing. Hidden, never deleted.
 * What a template does NOT carry: subtasks (no subtask entity exists — the checklist items are the task's only decomposable unit), assignees (the
 * holders live in the matrix cells of the task's level and region, not on the task), attachments (document slots belong to the task's definition)
 * and recurring settings (no recurring-task mechanism exists).
 */
@Injectable()
export class TaskTemplatesService {
  constructor(
    private readonly db: DbService,
    private readonly detail: TaskDetailService,
    private readonly workflow: WorkflowService,
    private readonly checklist: TaskChecklistService,
  ) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async list(q: Record<string, unknown>): Promise<{ items: TaskTemplateDto[] }> {
    const code = parse(CODE, oneParam(q, 'task_code'));
    return { items: await this.run<TaskTemplateDto[]>(Prisma.sql`SELECT task_tpl_list(${code}::text) AS r`) };
  }

  /** Snapshot the source task (its values, checklist labels and planned date) under a name. */
  async save(auth: AuthContext, body: unknown): Promise<TaskTemplateDto> {
    const b = parse(saveSchema, body);
    const task = await this.detail.get(auth, b.task_id);
    const items = await this.checklist.list(b.task_id);
    return this.run<TaskTemplateDto>(Prisma.sql`SELECT task_tpl_save(${task.task_code}::text, ${b.name}::text, ${JSON.stringify(task.values ?? {})}::jsonb, ${JSON.stringify(items.items.map((i) => i.label))}::jsonb, ${task.planned_date ?? null}::date) AS r`);
  }

  /**
   * Apply a template to a task. The caller picks which properties carry over (`include`: description, checklist, dates; all on when omitted).
   * The template only applies to a task of the same task code — its values belong to that task's fields. Checklist labels already on the target
   * are skipped, so a replayed apply adds nothing twice.
   */
  async apply(auth: AuthContext, rawId: string, body: unknown): Promise<TaskTemplateApplyDto> {
    if (!uuidSchema.safeParse(rawId).success) throw problems.notFound();
    const b = parse(applySchema, body);
    const tpl = await this.run<TaskTemplateDto>(Prisma.sql`SELECT task_tpl_get(${rawId}::uuid) AS r`);
    const target = await this.detail.get(auth, b.task_id);
    if (tpl.task_code !== target.task_code) {
      throw problems.validation([{ path: '/task_id', code: 'invalid', message: `This template is for ${tpl.task_code}.` }]);
    }
    const inc = { description: b.include?.description ?? true, checklist: b.include?.checklist ?? true, dates: b.include?.dates ?? true };
    const applied = { description: false, checklist: 0, dates: false };
    const patch: Record<string, unknown> = {};
    if (inc.description && Object.keys(tpl.description).length > 0) { patch.values = tpl.description; applied.description = true; }
    if (inc.dates && tpl.planned_date) { patch.planned_date = tpl.planned_date; applied.dates = true; }
    if (Object.keys(patch).length > 0) await this.workflow.saveEntry(auth, b.task_id, `"${target.version}"`, patch);
    if (inc.checklist && tpl.checklist.length > 0) {
      const have = new Set((await this.checklist.list(b.task_id)).items.map((i) => i.label));
      for (const label of tpl.checklist) {
        if (have.has(label)) continue;
        await this.checklist.add(b.task_id, { label });
        applied.checklist += 1;
      }
    }
    return { task: await this.detail.get(auth, b.task_id), applied };
  }

  archive(id: string): Promise<TaskTemplateDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.run(Prisma.sql`SELECT task_tpl_archive(${id}::uuid) AS r`);
  }
}
