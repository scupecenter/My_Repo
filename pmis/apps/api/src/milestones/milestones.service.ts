import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseLimit } from '../common/cursor';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const flagSchema = z.object({ is_milestone: z.boolean() }).strict();

export type MilestoneKind = 'task' | 'record';

/**
 * FT-12 (0.15.4255): one row of the milestone rollup — a user-flagged task or register record, outside the site workflow.
 * The date is the task's planned (else due) date; a record has no single key date, so its date is null. `can_edit` is whether the
 * caller may (un)mark this row. This is not a computed site-workflow milestone (MS1–MS10) and not the workflow milestone task.
 */
export interface MilestoneItemDto {
  kind: MilestoneKind;
  id: string;
  entity_id: string | null;
  code: string;
  title: string;
  site_id: string | null;
  site_code: string | null;
  site_name: string | null;
  region_id: number | null;
  state: string;
  date: string | null;
  link: string;
  can_edit: boolean;
}

interface TaskRow {
  id: string; site_id: string; site_code: string; site_name: string; region_id: number;
  task_code: string; name_en: string; state: string; date: string | null;
}
interface RecordRow {
  id: string; entity_id: string; register_key: string; site_id: string | null; site_code: string | null;
  site_name: string | null; region_id: number | null; state: string; title: string;
}

/**
 * FT-12 (0.15.4255): generic project milestones. A milestone flag on any task instance or register record, marking a user-defined
 * key date, with a rollup outside the site workflow. The flag is light display state (migration 4255): it does not bump the If-Match
 * version and changes no progress, gate or approval rule. Setting it needs the edit right in the row's region; reading follows the
 * same region/module scope as the task list and the register lists.
 */
@Injectable()
export class MilestonesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async list(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: MilestoneItemDto[] }> {
    const limit = parseLimit(oneParam(q, 'limit'));
    const items: MilestoneItemDto[] = [];
    const taskRegions = await this.access.requireRegions('sites', 'view');
    const taskCond = taskRegions === null ? Prisma.sql`true` : Prisma.sql`t.region_id = ANY(${taskRegions}::int[])`;
    const tasks = await this.db.tx.$queryRaw<TaskRow[]>(Prisma.sql`
      SELECT t.id::text AS id, t.site_id::text AS site_id, s.site_code, s.name AS site_name, t.region_id,
        td.code AS task_code, td.name_en, t.state::text AS state, coalesce(t.planned_date, t.due_date)::text AS date
      FROM task_instances t JOIN task_definitions td ON td.id = t.task_def_id JOIN sites s ON s.id = t.site_id
      WHERE t.is_milestone AND ${taskCond} ORDER BY date NULLS LAST, s.site_code, td.code`);
    for (const t of tasks) {
      const can = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT task_milestone_can_edit(${t.id}::uuid) AS ok`;
      items.push({
        kind: 'task', id: t.id, entity_id: null, code: t.task_code, title: t.name_en, site_id: t.site_id,
        site_code: t.site_code, site_name: t.site_name, region_id: t.region_id, state: t.state, date: t.date,
        link: `/tasks/${t.id}`, can_edit: can[0]?.ok === true,
      });
    }
    const recs = await this.db.tx.$queryRaw<RecordRow[]>(Prisma.sql`
      SELECT r.id::text AS id, r.entity_id::text AS entity_id, r.register_key, r.site_id::text AS site_id,
        s.site_code, s.name AS site_name, r.region_id, r.state, reg_label(r.id) AS title
      FROM register_records r JOIN register_definitions d ON d.register_key = r.register_key
      LEFT JOIN sites s ON s.id = r.site_id
      WHERE r.is_current AND r.is_milestone AND r.state <> 'voided' ORDER BY r.created_at DESC`);
    const regionsByModule = new Map<string, number[] | null>();
    for (const r of recs) {
      const d = await this.db.tx.$queryRaw<{ m: string }[]>(Prisma.sql`SELECT module_key AS m FROM register_definitions WHERE register_key = ${r.register_key}`);
      const module = d[0]?.m;
      if (!module) continue;
      if (!regionsByModule.has(module)) regionsByModule.set(module, await this.access.regions(module, 'view'));
      const regs = regionsByModule.get(module) as number[] | null;
      if (regs !== null && r.region_id !== null && !regs.includes(r.region_id)) continue;
      if (regs !== null && regs.length === 0 && r.region_id === null) {
        // A global record still needs the module view; regions() answers [] only when the module is entirely out of scope.
        continue;
      }
      const can = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT record_milestone_can_edit(${r.id}::uuid) AS ok`;
      items.push({
        kind: 'record', id: r.id, entity_id: r.entity_id, code: r.register_key, title: r.title, site_id: r.site_id,
        site_code: r.site_code, site_name: r.site_name, region_id: r.region_id, state: r.state, date: null,
        link: `/registers/${r.register_key}/records/${r.id}`, can_edit: can[0]?.ok === true,
      });
    }
    items.sort((a, b) => {
      if (a.date === null && b.date !== null) return 1;
      if (a.date !== null && b.date === null) return -1;
      if (a.date !== null && b.date !== null && a.date !== b.date) return a.date < b.date ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
    void auth;
    return { items: items.slice(0, limit) };
  }

  /** The task, when the caller may see it (404 otherwise); the database door then checks the edit right. */
  async setTaskMilestone(auth: AuthContext, rawId: string, raw: unknown): Promise<{ task_id: string; is_milestone: boolean }> {
    const id = parse(uuidSchema, rawId);
    const b = parse(flagSchema, raw);
    const regions = await this.access.requireRegions('sites', 'view');
    const rows = await this.db.tx.$queryRaw<{ region_id: number }[]>`SELECT region_id FROM task_instances WHERE id = ${id}::uuid`;
    const t = rows[0];
    if (!t || (regions !== null && !regions.includes(t.region_id))) throw problems.notFound('The task does not exist or is not visible to you.');
    await this.db.tx.$executeRaw`SELECT task_set_milestone(${id}::uuid, ${b.is_milestone}::boolean)`;
    const after = await this.db.tx.$queryRaw<{ f: boolean }[]>`SELECT is_milestone AS f FROM task_instances WHERE id = ${id}::uuid`;
    void auth;
    return { task_id: id, is_milestone: after[0]?.f === true };
  }

  /** The record, when the caller may see it (404 otherwise); the database door then checks the edit right. */
  async setRecordMilestone(auth: AuthContext, key: string, rawId: string, raw: unknown): Promise<{ record_id: string; entity_id: string; is_milestone: boolean }> {
    const id = parse(uuidSchema, rawId);
    const b = parse(flagSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ id: string; entity_id: string; module: string; region_id: number | null }[]>(Prisma.sql`
      SELECT r.id::text AS id, r.entity_id::text AS entity_id, d.module_key AS module, r.region_id
      FROM register_records r JOIN register_definitions d ON d.register_key = r.register_key
      WHERE r.id = ${id}::uuid AND r.register_key = ${key}`);
    const r = rows[0];
    if (!r) throw problems.notFound('The record does not exist or is not visible to you.');
    const regions = await this.access.requireRegions(r.module, 'view');
    if (regions !== null && r.region_id !== null && !regions.includes(r.region_id)) throw problems.notFound('The record does not exist or is not visible to you.');
    await this.db.tx.$executeRaw`SELECT record_set_milestone(${id}::uuid, ${b.is_milestone}::boolean)`;
    const after = await this.db.tx.$queryRaw<{ f: boolean }[]>`SELECT is_milestone AS f FROM register_records WHERE id = ${id}::uuid`;
    void auth;
    return { record_id: id, entity_id: r.entity_id, is_milestone: after[0]?.f === true };
  }
}
