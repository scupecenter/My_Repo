import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const reason = z.string().trim().min(3).max(1000);
const PMO_TYPES = ['supportive', 'controlling', 'directive', 'strategic'] as const;
const CRITERION_CODE = /^[a-z][a-z0-9_]{1,40}$/;

const criterionSchema = z.object({
  code: z.string().regex(CRITERION_CODE),
  label_en: z.string().trim().min(1).max(80),
  label_ar: z.string().trim().max(80).nullable().optional(),
  weight: z.number().int().min(1).max(100),
}).strict();
const settingsSchema = z.object({
  pmo_type: z.enum(PMO_TYPES),
  scoring_criteria: z.array(criterionSchema).min(1).max(12),
  funding_ceiling: z.number().min(0).nullable(),
  min_total_score: z.number().min(0).max(5).optional(),
  reason,
}).strict();
const submitSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  site_id: uuidSchema,
  requested_amount: z.number().positive().max(1_000_000_000_000),
}).strict();
const scoreSchema = z.object({
  scores: z.array(z.object({ criterion_code: z.string().regex(CRITERION_CODE), score: z.number().int().min(0).max(5) }).strict()).min(1).max(12),
  reason,
}).strict();
const decideSchema = z.object({
  decision: z.enum(['accept', 'defer', 'reject']),
  funding_amount: z.number().min(0).max(1_000_000_000_000).nullable().optional(),
  reason,
  governance_decision_id: uuidSchema.nullable().optional(),
  // DOM-15: accept choices the born project carries.
  project_manager_id: uuidSchema.nullable().optional(),
  project_type: z.enum(['delivery', 'program', 'operations', 'strategic']).nullable().optional(),
  go_live_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  portfolio_id: uuidSchema.nullable().optional(),
  funding_currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
}).strict();
const withdrawSchema = z.object({ reason: z.string().trim().max(1000).optional() }).strict();
const scenarioSchema = z.object({
  id: uuidSchema.nullable().optional(),
  name: z.string().trim().min(3).max(120),
  funding_level: z.number().positive().max(1_000_000_000_000),
  note: z.string().trim().max(1000).nullable().optional(),
  is_active: z.boolean().optional(),
  reason,
}).strict();

type Json = Record<string, unknown>;

/**
 * PMO demand intake, scoring, funding decisions and funding scenarios (PMO-02, migration 9612).
 * The database decides every rule; writes go through the audited admin_* / me_* functions (owner pmis_definer).
 * The PMO type is a setting only: nothing in this service branches on it, so every feature and every setting is
 * available under every type. CG-07: the type is read live from the pmo.type setting (PMO-13, #3865) inside
 * pmo_settings_json() whenever that row exists, with the stored pmo.demand value only as the fallback until
 * #3865 lands; a save carrying a different type is refused. Decision rights hook into the existing gates (System Admin + step-up + reason, the
 * requester never decides an own demand); a governance/quorum decision attaches by id when one exists instead of
 * duplicating gate logic. The project/site structure (site_id) and the capacity data (crews per region in the
 * scenario read) are consumed, not rebuilt.
 */
@Injectable()
export class PmoDemandService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  // ------------------------------------------------------------------ settings
  /**
   * The canonical pmo_settings_json() returns the union PMO document; this endpoint
   * serves only the demand section, with demand_version as its ETag version.
   */
  private demandSettings(j: Json): { body: Json; version: number } {
    const version = typeof j.demand_version === 'number' ? j.demand_version : 1;
    return {
      body: {
        pmo_type: j.pmo_type,
        scoring_criteria: j.scoring_criteria,
        funding_ceiling: j.funding_ceiling ?? null,
        min_total_score: j.min_total_score ?? 3,
        version,
      },
      version,
    };
  }

  /** GET /settings/pmo-demand */
  async settings(auth: AuthContext): Promise<{ body: Json; version: number }> {
    await this.access.requireModuleView(auth, 'admin.settings');
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`SELECT pmo_settings_json() AS j`);
    return this.demandSettings(r[0]!.j);
  }

  /** PUT /settings/pmo-demand (System Admin via the door, step-up): criteria weights must add to 100. */
  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<{ body: Json; version: number }> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(settingsSchema, raw);
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`
      SELECT admin_save_pmo_settings(${JSON.stringify({ pmo_type: b.pmo_type, scoring_criteria: b.scoring_criteria, funding_ceiling: b.funding_ceiling, ...(b.min_total_score !== undefined ? { min_total_score: b.min_total_score } : {}) })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.demandSettings(r[0]!.j);
  }

  // ------------------------------------------------------------------ demands
  private async demandRow(id: string): Promise<Json | null> {
    const rows = await this.db.tx.$queryRaw<Json[]>(Prisma.sql`SELECT * FROM pmo_demand_row(${id}::uuid)`);
    return rows[0] ?? null;
  }

  /** GET /pmo-demands?status=&mine= — the full list needs admin.settings view; mine=1 lists the caller's own. */
  async list(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: Json[] }> {
    const mine = oneParam(q, 'mine') === '1';
    if (mine) {
      const rows = await this.db.tx.$queryRaw<Json[]>(Prisma.sql`SELECT * FROM me_pmo_demands_json()`);
      return { items: rows };
    }
    await this.access.requireModuleView(auth, 'admin.settings');
    const status = oneParam(q, 'status');
    if (status !== undefined && !['submitted', 'scored', 'accepted', 'deferred', 'rejected', 'withdrawn'].includes(status)) {
      throw problems.validation([{ path: '/status', code: 'invalid', message: 'status is submitted, scored, accepted, deferred, rejected or withdrawn.' }]);
    }
    const rows = await this.db.tx.$queryRaw<Json[]>(Prisma.sql`SELECT * FROM pmo_demands_json(${status ?? null}::text)`);
    return { items: rows };
  }

  /** GET /pmo-demands/{id} — the demand with its per-criterion scores. Admins see all; others see only their own. */
  async one(auth: AuthContext, rawId: string): Promise<Json> {
    const id = parse(uuidSchema, rawId);
    const row = await this.demandRow(id);
    if (!row) throw problems.notFound('The demand does not exist.');
    const isAdmin = await this.access.hasGrant(auth, 'admin.settings', 'view');
    if (!isAdmin && row.requested_by !== auth.user.id) throw problems.notFound('The demand does not exist.');
    const scores = await this.db.tx.$queryRaw<Json[]>(Prisma.sql`SELECT * FROM pmo_demand_scores_json(${id}::uuid)`);
    return { ...row, scores };
  }

  /** POST /pmo-demands — any signed-in user submits a project demand for a site. */
  async submit(auth: AuthContext, raw: unknown): Promise<Json> {
    void auth;
    const b = parse(submitSchema, raw);
    const r = await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`
      SELECT me_pmo_demand_submit(${b.title}::text, ${b.description ?? null}::text, ${b.site_id}::uuid, ${b.requested_amount}::numeric) AS r`);
    const row = await this.demandRow(r[0]!.r);
    if (!row) throw problems.notFound('The demand does not exist.');
    return row;
  }

  /** POST /pmo-demands/{id}/score (step-up) — one score of 0 to 5 per criterion in force; the weighted total is stored. */
  async score(auth: AuthContext, rawId: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const id = parse(uuidSchema, rawId);
    const b = parse(scoreSchema, raw);
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT pmo_demand_score(${id}::uuid, ${JSON.stringify(b.scores)}::jsonb, ${b.reason}::text, ${version}::int)`);
    return this.one(auth, id);
  }

  /** POST /pmo-demands/{id}/decide (step-up) — accept, defer or reject with a reason; accept needs a score and funding within the ceiling. */
  async decide(auth: AuthContext, rawId: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const id = parse(uuidSchema, rawId);
    const b = parse(decideSchema, raw);
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT pmo_demand_decide(${id}::uuid, ${b.decision}::text, ${b.funding_amount ?? null}::numeric, ${b.reason}::text, ${version}::int, ${b.governance_decision_id ?? null}::uuid, ${JSON.stringify({
        project_manager_id: b.project_manager_id ?? null, project_type: b.project_type ?? null,
        go_live_date: b.go_live_date ?? null, portfolio_id: b.portfolio_id ?? null,
        funding_currency: b.funding_currency ?? null })}::jsonb)`);
    return this.one(auth, id);
  }

  /** POST /pmo-demands/{id}/withdraw — the requester withdraws an own demand that is still submitted or scored. */
  async withdraw(auth: AuthContext, rawId: string, raw: unknown): Promise<Json> {
    const id = parse(uuidSchema, rawId);
    const b = parse(withdrawSchema, raw ?? {});
    // $executeRaw, not $queryRaw: the door returns void, which Prisma cannot deserialize as a column.
    await this.db.tx.$executeRaw(Prisma.sql`SELECT me_pmo_demand_withdraw(${id}::uuid, ${b.reason ?? null}::text)`);
    return this.one(auth, id);
  }

  // ------------------------------------------------------------------ funding scenarios
  /** GET /pmo-funding-scenarios */
  async scenarios(auth: AuthContext): Promise<{ items: Json[] }> {
    await this.access.requireModuleView(auth, 'admin.settings');
    const rows = await this.db.tx.$queryRaw<Json[]>(Prisma.sql`SELECT * FROM pmo_funding_scenarios_json()`);
    return { items: rows };
  }

  /** POST /pmo-funding-scenarios (step-up) — creates or updates a named what-if funding level. */
  async saveScenario(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(scenarioSchema, raw);
    await this.stepUp.require(auth);
    // If-Match guards an update only; a create has no version yet (428 would refuse every new scenario).
    const version = b.id ? parseIfMatch(ifMatch) : null;
    const r = await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`
      SELECT admin_save_pmo_funding_scenario(${b.id ?? null}::uuid, ${b.name}::text, ${b.funding_level}::numeric, ${b.note ?? null}::text, ${b.is_active ?? null}::boolean, ${b.reason}::text, ${version}::int) AS r`);
    return this.scenario(auth, r[0]!.r);
  }

  /** GET /pmo-funding-scenarios/{id} — the what-if allocation: committed accepted funding, then scored demands in score order until the level runs out. */
  async scenario(auth: AuthContext, rawId: string): Promise<Json> {
    const id = parse(uuidSchema, rawId);
    await this.access.requireModuleView(auth, 'admin.settings');
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`SELECT pmo_funding_scenario_json(${id}::uuid) AS j`);
    return r[0]!.j;
  }
}
