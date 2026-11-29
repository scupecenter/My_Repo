import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

export interface ChecklistItemDto {
  id: string; position: number; label: string; done: boolean;
  done_by: { id: string; display_name: string } | null; done_at: string | null;
}

const addSchema = z.object({ label: z.string().trim().min(1).max(200) }).strict();
const setSchema = z.object({ done: z.boolean() }).strict();

interface Row { id: string; position: number; label: string; done: boolean; by_id: string | null; by_name: string | null; done_at: Date | null }

/**
 * Task checklist (contract 0.15.887, migration 0887, N-067 part 2): the items of a task and a tick on each. Reading follows the task's read scope;
 * adding, ticking and removing need the sites edit right in the task's region. The database (task_checklist_add / _set / _remove) checks both and writes.
 */
@Injectable()
export class TaskChecklistService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** The task id, when the caller may see the task in the Site Register (404 otherwise). */
  private async task(rawId: string): Promise<string> {
    const id = parse(uuidSchema, rawId);
    const regions = await this.access.requireRegions('sites', 'view');
    const r = await this.db.tx.$queryRaw<{ region_id: number }[]>`SELECT region_id FROM task_instances WHERE id = ${id}::uuid`;
    const t = r[0];
    if (!t || (regions !== null && !regions.includes(t.region_id))) throw problems.notFound('The task does not exist or is not visible to you.');
    return id;
  }

  private async items(taskId: string): Promise<ChecklistItemDto[]> {
    const rows = await this.db.tx.$queryRaw<Row[]>`
      SELECT i.id::text AS id, i.position, i.label, i.done, i.done_by::text AS by_id, u.display_name AS by_name, i.done_at
      FROM task_checklist_items i LEFT JOIN users u ON u.id = i.done_by
      WHERE i.task_id = ${taskId}::uuid ORDER BY i.position, i.created_at`;
    return rows.map((r) => ({
      id: r.id, position: r.position, label: r.label, done: r.done,
      done_by: r.by_id ? { id: r.by_id, display_name: r.by_name ?? '' } : null, done_at: r.done_at?.toISOString() ?? null,
    }));
  }

  private async owned(taskId: string, rawItem: string): Promise<string> {
    const id = parse(uuidSchema, rawItem);
    const r = await this.db.tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM task_checklist_items WHERE id = ${id}::uuid AND task_id = ${taskId}::uuid`;
    if (Number(r[0]?.n ?? 0) === 0) throw problems.notFound('The checklist item does not exist on this task.');
    return id;
  }

  async list(rawTask: string) {
    const taskId = await this.task(rawTask);
    const can = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT task_checklist_can_edit(${taskId}::uuid) AS ok`;
    const items = await this.items(taskId);
    return { task_id: taskId, can_edit: can[0]?.ok === true, done: items.filter((i) => i.done).length, total: items.length, items };
  }

  async add(rawTask: string, raw: unknown): Promise<ChecklistItemDto> {
    const taskId = await this.task(rawTask);
    const b = parse(addSchema, raw);
    const r = await this.db.tx.$queryRaw<{ id: string }[]>`SELECT task_checklist_add(${taskId}::uuid, ${b.label}::text)::text AS id`;
    return (await this.items(taskId)).find((i) => i.id === r[0]!.id) as ChecklistItemDto;
  }

  async set(rawTask: string, rawItem: string, raw: unknown): Promise<ChecklistItemDto> {
    const taskId = await this.task(rawTask);
    const id = await this.owned(taskId, rawItem);
    const b = parse(setSchema, raw);
    await this.db.tx.$executeRaw`SELECT task_checklist_set(${id}::uuid, ${b.done}::boolean)`;
    return (await this.items(taskId)).find((i) => i.id === id) as ChecklistItemDto;
  }

  async remove(rawTask: string, rawItem: string): Promise<void> {
    const taskId = await this.task(rawTask);
    const id = await this.owned(taskId, rawItem);
    await this.db.tx.$executeRaw`SELECT task_checklist_remove(${id}::uuid)`;
  }
}
