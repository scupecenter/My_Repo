import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { AccessService } from '../access/access.service';
import { StepUpService } from '../auth/step-up.service';
import { DbService } from '../db/db.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const date = z.string().regex(dateRe);
const personId = uuidSchema.nullable().optional();
const personName = z.string().trim().min(1).max(120).nullable().optional();
const mode = z.enum(['hours', 'percentages']);
const proposal = z.object({
  site_id: uuidSchema,
  person_id: uuidSchema.nullable().optional(),
  person_name: z.string().trim().min(1).max(120).nullable().optional(),
  skill_code: z.string().regex(/^[a-z0-9_]{2,30}$/),
  mode,
  hours: z.number().gt(0).max(10000).nullable().optional(),
  pct: z.number().int().min(1).max(100).nullable().optional(),
  start_date: date,
  end_date: date,
  note: z.string().max(1000).nullable().optional(),
}).strict().refine((p) => (p.mode === 'hours' ? p.hours !== undefined && p.hours !== null : p.pct !== undefined && p.pct !== null), {
  message: 'hours mode needs hours, percentages mode needs pct.',
});
const proposals = z.array(proposal).max(20);
const requestSchema = z.object({
  site_id: uuidSchema,
  person_id: personId,
  person_name: personName,
  skill_code: z.string().regex(/^[a-z0-9_]{2,30}$/),
  mode,
  hours: z.number().gt(0).max(10000).nullable().optional(),
  pct: z.number().int().min(1).max(100).nullable().optional(),
  start_date: date,
  end_date: date,
  note: z.string().max(1000).nullable().optional(),
}).strict().refine((p) => (p.mode === 'hours' ? p.hours !== undefined && p.hours !== null : p.pct !== undefined && p.pct !== null), {
  message: 'hours mode needs hours, percentages mode needs pct.',
});
const decisionSchema = z.object({ version: z.number().int().min(1), reason: z.string().trim().min(3).max(1000) }).strict();
const resolveSchema = z.object({
  version: z.number().int().min(1),
  action: z.enum(['move', 'reduce', 'reassign']),
  start_date: date.nullable().optional(),
  end_date: date.nullable().optional(),
  hours: z.number().gt(0).max(10000).nullable().optional(),
  pct: z.number().int().min(1).max(100).nullable().optional(),
  person_id: personId,
  person_name: personName,
  reason: z.string().trim().min(3).max(1000),
}).strict();
const simulateSchema = z.object({
  region_id: z.number().int().min(1).max(999999).nullable().optional(),
  proposals,
}).strict();
const saveSchema = z.object({
  name: z.string(),
  note: z.string().nullable().optional(),
  region_id: z.number().int().min(1).max(999999).nullable().optional(),
  proposals,
  version: z.number().int().min(1).optional(),
}).strict();

const settingsBody = z.object({
  pmo_type: z.enum(['supportive', 'controlling', 'directive', 'strategic']),
  default_mode: z.enum(['hours', 'percentages']),
  default_weekly_hours: z.number().int().min(1).max(168),
  over_allocation_pct: z.number().int().min(50).max(200),
  request_ttl_days: z.number().int().min(1).max(30),
  simulation_weeks: z.number().int().min(1).max(26),
  notify_decisions: z.boolean(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface PmoAllocationSettingsDto {
  pmo_type: 'supportive' | 'controlling' | 'directive' | 'strategic';
  default_mode: 'hours' | 'percentages';
  default_weekly_hours: number;
  over_allocation_pct: number;
  request_ttl_days: number;
  simulation_weeks: number;
  notify_decisions: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * PMO-04 (migration 9647): dated resource allocation by hours or percentages, with skills matching, a request-and-commit workflow,
 * conflict resolution and a simulation that never writes. Every rule (the regions, the grant, the capacity, the conflict) lives in the
 * database functions; this layer only shapes the call. A simulation is never applied before approval.
 */
@Injectable()
export class PmoAllocationService {
  constructor(private readonly db: DbService, private readonly limiter: RateLimiter, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  getSettings(): Promise<PmoAllocationSettingsDto> {
    return this.call(Prisma.sql`SELECT pmo_allocation_state() AS j`) as Promise<PmoAllocationSettingsDto>;
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<PmoAllocationSettingsDto> {
    const { reason, ...body } = parse(settingsBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.call(Prisma.sql`SELECT admin_set_pmo_allocation(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS j`) as Promise<PmoAllocationSettingsDto>;
  }

  /** A simulation materialises the whole load table; cap it per user so it cannot be used to exhaust the database. */
  private async limit(auth: AuthContext): Promise<void> {
    const wait = await this.limiter.hit(`pmo-alloc-simulate:${auth.user.id}`, 10, 60_000);
    if (wait) throw problems.rateLimited(wait);
  }

  async list(q: Record<string, unknown>): Promise<unknown> {
    const region = q.region_id === undefined ? null : Number(q.region_id);
    if (region !== null && (!Number.isInteger(region) || region < 1)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'A region id.' }]);
    const status = typeof q.status === 'string' ? q.status : null;
    const person = typeof q.person_id === 'string' ? q.person_id : null;
    const site = typeof q.site_id === 'string' ? q.site_id : null;
    const from = typeof q.from === 'string' && dateRe.test(q.from) ? q.from : null;
    const to = typeof q.to === 'string' && dateRe.test(q.to) ? q.to : null;
    if (person !== null && !uuidSchema.safeParse(person).success) throw problems.notFound();
    if (site !== null && !uuidSchema.safeParse(site).success) throw problems.notFound();
    return this.call(Prisma.sql`SELECT pmo_alloc_list(${region}::integer, ${status}::text, ${person}::uuid, ${site}::uuid, ${from}::date, ${to}::date) AS j`);
  }

  async exportCsv(q: Record<string, unknown>): Promise<string> {
    const region = q.region_id === undefined ? null : Number(q.region_id);
    if (region !== null && (!Number.isInteger(region) || region < 1)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'A region id.' }]);
    const status = typeof q.status === 'string' ? q.status : null;
    return this.call(Prisma.sql`SELECT pmo_alloc_export(${region}::integer, ${status}::text) AS j`) as Promise<string>;
  }

  async get(id: string): Promise<unknown> {
    return this.call(Prisma.sql`SELECT pmo_alloc_get(${this.id(id)}::uuid) AS j`);
  }

  async request(auth: AuthContext, body: unknown): Promise<unknown> {
    const b = parse(requestSchema, body ?? {});
    return this.call(Prisma.sql`SELECT pmo_alloc_request(${b.site_id}::uuid, ${b.person_id ?? null}::uuid, ${b.person_name ?? null}::text,
      ${b.skill_code}::text, ${b.mode}::text, ${b.hours ?? null}::numeric, ${b.pct ?? null}::integer,
      ${b.start_date}::date, ${b.end_date}::date, ${b.note ?? null}::text) AS j`);
  }

  async commit(auth: AuthContext, id: string, body: unknown): Promise<unknown> {
    const b = parse(decisionSchema, body ?? {});
    return this.call(Prisma.sql`SELECT pmo_alloc_commit(${this.id(id)}::uuid, ${b.version}::integer, ${b.reason}::text) AS j`);
  }

  async release(auth: AuthContext, id: string, body: unknown): Promise<unknown> {
    const b = parse(decisionSchema, body ?? {});
    return this.call(Prisma.sql`SELECT pmo_alloc_release(${this.id(id)}::uuid, ${b.version}::integer, ${b.reason}::text) AS j`);
  }

  async cancel(auth: AuthContext, id: string, body: unknown): Promise<unknown> {
    const b = parse(decisionSchema, body ?? {});
    return this.call(Prisma.sql`SELECT pmo_alloc_cancel(${this.id(id)}::uuid, ${b.version}::integer, ${b.reason}::text) AS j`);
  }

  async resolve(auth: AuthContext, id: string, body: unknown): Promise<unknown> {
    const b = parse(resolveSchema, body ?? {});
    return this.call(Prisma.sql`SELECT pmo_alloc_resolve(${this.id(id)}::uuid, ${b.version}::integer, ${b.action}::text,
      ${b.start_date ?? null}::date, ${b.end_date ?? null}::date, ${b.hours ?? null}::numeric, ${b.pct ?? null}::integer,
      ${b.person_id ?? null}::uuid, ${b.person_name ?? null}::text, ${b.reason}::text) AS j`);
  }

  async conflicts(q: Record<string, unknown>): Promise<unknown> {
    const region = q.region_id === undefined ? null : Number(q.region_id);
    if (region !== null && (!Number.isInteger(region) || region < 1)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'A region id.' }]);
    const from = typeof q.from === 'string' && dateRe.test(q.from) ? q.from : null;
    const to = typeof q.to === 'string' && dateRe.test(q.to) ? q.to : null;
    return this.call(Prisma.sql`SELECT pmo_alloc_conflicts(${region}::integer, ${from}::date, ${to}::date) AS j`);
  }

  async skills(personId: string, skill: string): Promise<unknown> {
    if (!/^[a-z0-9_]{2,30}$/.test(skill)) throw problems.notFound();
    return this.call(Prisma.sql`SELECT pmo_alloc_skills(${this.id(personId)}::uuid, ${skill}::text) AS j`);
  }

  async simulate(auth: AuthContext, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(simulateSchema, body ?? {});
    return this.call(Prisma.sql`SELECT pmo_alloc_simulate(${JSON.stringify(b.proposals)}::jsonb, ${b.region_id ?? null}::integer) AS j`);
  }

  async listSimulations(): Promise<unknown> {
    return this.call(Prisma.sql`SELECT pmo_alloc_simulations_json() AS j`);
  }

  async getSimulation(id: string): Promise<unknown> {
    return this.call(Prisma.sql`SELECT pmo_alloc_simulation_get(${this.id(id)}::uuid) AS j`);
  }

  async saveSimulation(auth: AuthContext, id: string | null, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const sid = id === null ? null : this.id(id);
    const b = parse(saveSchema, body ?? {});
    if (sid !== null && b.version === undefined) throw problems.validation([{ path: '/version', code: 'required', message: 'Send the version you read.' }]);
    return this.call(Prisma.sql`SELECT pmo_alloc_simulation_save(${sid}::uuid, ${b.name}::text, ${b.note ?? null}::text, ${b.region_id ?? null}::integer,
      ${JSON.stringify(b.proposals)}::jsonb, ${b.version ?? null}::integer) AS j`);
  }

  async hideSimulation(id: string): Promise<void> {
    const sid = this.id(id);
    await this.call(Prisma.sql`SELECT pmo_alloc_simulation_hide(${sid}::uuid)::text AS j`);
  }

  private id(v: string): string {
    if (!uuidSchema.safeParse(v).success) throw problems.notFound();
    return v;
  }

  private async call(sql: Prisma.Sql): Promise<unknown> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
      return rows[0]?.j ?? null;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
