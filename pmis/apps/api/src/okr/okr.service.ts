import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { RegistersService } from '../registers/registers.service';

const reason = z.string().trim().min(3).max(2000);
const title = z.string().trim().min(1).max(200);
const period = z.string().regex(/^\d{4}(-Q[1-4])?$/);
const goalBody = z.object({
  title_en: title, title_ar: z.string().trim().max(200).nullable().optional(), owner_user_id: z.guid().nullable().optional(), period,
  parent_goal_id: z.guid().nullable().optional(), status: z.enum(['draft', 'active', 'closed']), reason,
}).strict();
const krBody = z.object({
  title_en: title, title_ar: z.string().trim().max(200).nullable().optional(), metric: z.enum(['count', 'sum', 'avg', 'pct']), target: z.number().min(0).max(1e12),
  source_register: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/).nullable().optional(), source_field: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/).nullable().optional(),
  source_filter: z.record(z.string().max(60), z.union([z.string().max(200), z.number(), z.boolean()])).nullable().optional(), reason,
}).strict();
const linkBody = z.object({ kind: z.enum(['project', 'task', 'record']), ref_id: z.guid(), reason }).strict();
const visBody = z.object({ org_wide: z.boolean(), reason }).strict();
const blocksBody = z.object({ blocks: z.array(z.record(z.string(), z.unknown())).max(200), reason }).strict();

/**
 * I-7 slice (migrations 4245 and 4228, contract 0.15.5004): the goals layer (OKR) and the record's own page. The database decides every rule (who may edit, the
 * key result value is recomputed from the source register, never typed); this service only validates the shape and calls the doors.
 */
@Injectable()
export class OkrService {
  constructor(private readonly registers: RegistersService) {}

  private call<T>(auth: AuthContext, sql: Prisma.Sql) { return this.registers.call<T>(auth, sql); }

  /** GET /okr/goals */
  async overview(auth: AuthContext): Promise<{ items: unknown[] }> {
    return { items: await this.call<unknown[]>(auth, Prisma.sql`SELECT goal_overview() AS r`) };
  }

  /** GET /okr/goals/{id} */
  async detail(auth: AuthContext, id: string): Promise<unknown> {
    parse(uuidSchema, id);
    return this.call(auth, Prisma.sql`SELECT goal_detail(${id}::uuid) AS r`);
  }

  /** POST /okr/goals and PUT /okr/goals/{id} */
  async saveGoal(auth: AuthContext, id: string | null, raw: unknown): Promise<unknown> {
    if (id) parse(uuidSchema, id);
    const b = parse(goalBody, raw);
    const r = await this.call<{ id: string }>(auth, Prisma.sql`SELECT goal_save(${id}::uuid, ${b.title_en}::text, ${b.title_ar ?? null}::text, ${b.owner_user_id ?? null}::uuid, ${b.period}::text,
      ${b.parent_goal_id ?? null}::uuid, ${b.status}::text, ${b.reason}::text) AS r`);
    return this.detail(auth, r.id);
  }

  /** POST /okr/goals/{id}/key-results and PUT /okr/goals/{id}/key-results/{kid} */
  async saveKeyResult(auth: AuthContext, goal: string, kid: string | null, raw: unknown): Promise<unknown> {
    parse(uuidSchema, goal);
    if (kid) parse(uuidSchema, kid);
    const b = parse(krBody, raw);
    const r = await this.call<{ id: string }>(auth, Prisma.sql`SELECT goal_key_result_save(${kid}::uuid, ${goal}::uuid, ${b.title_en}::text, ${b.title_ar ?? null}::text, ${b.metric}::text, ${b.target}::numeric,
      ${b.source_register ?? null}::text, ${b.source_field ?? null}::text, ${JSON.stringify(b.source_filter ?? {})}::jsonb, ${b.reason}::text) AS r`);
    await this.call(auth, Prisma.sql`SELECT goal_key_result_refresh(${r.id}::uuid) AS r`);
    return this.detail(auth, goal);
  }

  /** POST /okr/goals/{id}/key-results/{kid}/refresh */
  async refresh(auth: AuthContext, goal: string, kid: string): Promise<unknown> {
    parse(uuidSchema, goal); parse(uuidSchema, kid);
    await this.call(auth, Prisma.sql`SELECT goal_key_result_refresh(${kid}::uuid) AS r`);
    return this.detail(auth, goal);
  }

  /** POST /okr/goals/{id}/links */
  async link(auth: AuthContext, goal: string, raw: unknown): Promise<unknown> {
    parse(uuidSchema, goal);
    const b = parse(linkBody, raw);
    await this.call(auth, Prisma.sql`SELECT goal_link_save(${goal}::uuid, ${b.kind}::text, ${b.ref_id}::uuid, ${b.reason}::text) AS r`);
    return this.detail(auth, goal);
  }

  /** The record must exist, be visible to the caller, and belong to the register named in the path: 404 otherwise (never the page of another register). */
  private async requireRecordIn(auth: AuthContext, key: string, entity: string): Promise<void> {
    parse(uuidSchema, entity);
    const k = await this.call<string | null>(auth, Prisma.sql`SELECT (SELECT register_key FROM register_records WHERE entity_id = ${entity}::uuid ORDER BY version_no DESC LIMIT 1) AS r`);
    if (!k || k !== key) throw problems.notFound();
  }

  /** GET /registers/{key}/records/{entity}/page */
  async pageGet(auth: AuthContext, key: string, entity: string): Promise<unknown> {
    await this.requireRecordIn(auth, key, entity);
    return this.call(auth, Prisma.sql`SELECT record_page_get(${entity}::uuid) AS r`);
  }

  /** PUT /registers/{key}/records/{entity}/page */
  async pageSave(auth: AuthContext, key: string, entity: string, raw: unknown): Promise<unknown> {
    await this.requireRecordIn(auth, key, entity);
    const b = parse(blocksBody, raw);
    await this.call(auth, Prisma.sql`SELECT record_page_save(${entity}::uuid, ${JSON.stringify(b.blocks)}::jsonb, ${b.reason}::text) AS r`);
    return this.pageGet(auth, key, entity);
  }

  /** GET /settings/goals-visibility: who reads goals (restricted by default). */
  async visibility(auth: AuthContext): Promise<{ version: number } & Record<string, unknown>> {
    return this.call(auth, Prisma.sql`SELECT goals_visibility_state() AS r`);
  }

  /** PUT /settings/goals-visibility (If-Match): System Admin only, reason, audited. */
  async setVisibility(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<{ version: number } & Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const b = parse(visBody, raw);
    return this.call(auth, Prisma.sql`SELECT admin_set_goals_visibility(${b.org_wide}::boolean, ${b.reason}::text, ${version}::int) AS r`);
  }
}
