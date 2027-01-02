import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;
const reason = z.string().trim().min(3).max(1000);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const settingsBody = z.object({
  enabled: z.boolean(), default_length_days: z.number().int().min(1).max(60),
  max_length_days: z.number().int().min(1).max(90), allow_scope_change_after_start: z.boolean(),
  velocity_window: z.number().int().min(1).max(24), reason,
}).strict();
const createBody = z.object({
  name: z.string().trim().min(1).max(120), goal: z.string().trim().max(1000).optional(),
  region_id: z.number().int().min(1), starts_on: date, ends_on: date,
  capacity_points: z.number().int().min(1).max(100000).optional(), reason,
}).strict();
const updateBody = z.object({
  name: z.string().trim().min(1).max(120).optional(), goal: z.string().trim().max(1000).nullable().optional(),
  starts_on: date.optional(), ends_on: date.optional(),
  capacity_points: z.number().int().min(1).max(100000).nullable().optional(), reason,
}).strict();
const transitionBody = z.object({ to: z.enum(['active', 'completed', 'cancelled']), reason }).strict();
const addItemBody = z.object({ task_id: z.guid(), points: z.number().int().min(1).max(100), reason }).strict();
const setItemBody = z.object({
  status: z.enum(['todo', 'in_progress', 'in_review', 'blocked', 'done']).optional(),
  points: z.number().int().min(1).max(100).optional(), reason,
}).strict().refine((v) => v.status !== undefined || v.points !== undefined, 'Say the new status or the new points.');
const reasonBody = z.object({ reason }).strict();

function uuidParam(id: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
  return id;
}
function regionParam(q: Record<string, unknown>, required: boolean): number | null {
  const v = oneParam(q, 'region_id');
  if (v === undefined || v === '') {
    if (required) throw problems.validation([{ path: '/region_id', code: 'required', message: 'region_id is required.' }]);
    return null;
  }
  const n = /^[0-9]{1,6}$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 1) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'region_id is a positive integer.' }]);
  return n;
}

/**
 * FT-28/FT-29/FT-30 (migration 4285): sprints over the existing workflow tasks of one region, with a backlog,
 * sprint planning, scope-change events, a sprint report, burndown/burnup and cumulative-flow series rebuilt
 * from those events, and per-sprint velocity. Reading needs the sites view right in the region, writing the
 * sites edit right; the settings door is a System Admin door. The sprint board never writes the workflow task.
 */
@Injectable()
export class AgileService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT agile`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT agile`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT agile`;
      throw p;
    }
  }

  async settings(): Promise<Json> {
    return this.door(Prisma.sql`SELECT agile_settings_state() AS r`);
  }

  async saveSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const version = parseIfMatch(ifMatch);
    const b = parse(settingsBody, raw);
    const { reason: r, ...cfg } = b;
    return this.door(Prisma.sql`SELECT admin_set_agile_settings(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS r`);
  }

  async list(q: Record<string, unknown>): Promise<Json> {
    const region = regionParam(q, false);
    return this.door(Prisma.sql`SELECT agile_sprints_list(${region}::int) AS r`);
  }

  async create(raw: unknown): Promise<Json> {
    const b = parse(createBody, raw);
    const { reason: r, ...payload } = b;
    return this.door(Prisma.sql`SELECT agile_sprint_create(${JSON.stringify(payload)}::jsonb, ${r}::text) AS r`);
  }

  async detail(id: string): Promise<Json> {
    return this.door(Prisma.sql`SELECT agile_sprint_detail(${uuidParam(id)}::uuid) AS r`);
  }

  async update(id: string, raw: unknown): Promise<Json> {
    const b = parse(updateBody, raw);
    const { reason: r, ...payload } = b;
    return this.door(Prisma.sql`SELECT agile_sprint_update(${uuidParam(id)}::uuid, ${JSON.stringify(payload)}::jsonb, ${r}::text) AS r`);
  }

  async transition(id: string, raw: unknown): Promise<Json> {
    const b = parse(transitionBody, raw);
    return this.door(Prisma.sql`SELECT agile_sprint_transition(${uuidParam(id)}::uuid, ${b.to}::text, ${b.reason}::text) AS r`);
  }

  async backlog(q: Record<string, unknown>): Promise<Json> {
    const region = regionParam(q, true);
    const limitRaw = oneParam(q, 'limit');
    const limit = limitRaw && /^[0-9]{1,6}$/.test(limitRaw) ? Number(limitRaw) : 100;
    return this.door(Prisma.sql`SELECT agile_backlog(${region}::int, ${limit}::int) AS r`);
  }

  async addItem(id: string, raw: unknown): Promise<Json> {
    const b = parse(addItemBody, raw);
    return this.door(Prisma.sql`SELECT agile_sprint_add_item(${uuidParam(id)}::uuid, ${b.task_id}::uuid, ${b.points}::int, ${b.reason}::text) AS r`);
  }

  async setItem(itemId: string, raw: unknown): Promise<Json> {
    const b = parse(setItemBody, raw);
    return this.door(Prisma.sql`SELECT agile_sprint_set_item(${uuidParam(itemId)}::uuid, ${b.status ?? null}::text, ${b.points ?? null}::int, ${b.reason}::text) AS r`);
  }

  async removeItem(itemId: string, raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    return this.door(Prisma.sql`SELECT agile_sprint_remove_item(${uuidParam(itemId)}::uuid, ${b.reason}::text) AS r`);
  }

  async report(id: string): Promise<Json> {
    const r = await this.door(Prisma.sql`SELECT agile_sprint_report(${uuidParam(id)}::uuid) AS r`);
    const scope = Number(r.scope_points ?? 0);
    const done = Number(r.done_points ?? 0);
    return { ...r, remaining_points: scope - done, completion_pct: scope > 0 ? Math.round((done / scope) * 1000) / 10 : 0 };
  }

  async series(id: string): Promise<Json> {
    return this.door(Prisma.sql`SELECT agile_sprint_series(${uuidParam(id)}::uuid) AS r`);
  }

  async velocity(q: Record<string, unknown>): Promise<Json> {
    const region = regionParam(q, true);
    const r = await this.door(Prisma.sql`SELECT agile_velocity(${region}::int) AS r`);
    const sprints = (r.sprints as Json[] | undefined) ?? [];
    const avg = sprints.length
      ? Math.round((sprints.reduce((a, s) => a + Number(s.done_points ?? 0), 0) / sprints.length) * 10) / 10
      : 0;
    return { ...r, average_done_points: avg };
  }

  // --- Hybrid delivery (9926) ---
  async hybridSettings(): Promise<Json> {
    return this.door(Prisma.sql`SELECT agile_hybrid_settings_state() AS r`);
  }
  async saveHybridSettings(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const b = parse(z.object({ settings: z.record(z.string(), z.unknown()), reason,
      version: z.number().int().optional() }).strict(), raw);
    return this.door(Prisma.sql`SELECT admin_set_agile_hybrid_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS r`);
  }
  async deliveryModes(): Promise<Json> {
    return this.door(Prisma.sql`SELECT agile_delivery_modes_json() AS r`);
  }
  async saveDeliveryMode(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const b = parse(z.object({ record: z.record(z.string(), z.unknown()), reason }).strict(), raw);
    return this.door(Prisma.sql`SELECT agile_delivery_mode_save(${JSON.stringify(b.record)}::jsonb, ${b.reason}::text) AS r`);
  }

}
