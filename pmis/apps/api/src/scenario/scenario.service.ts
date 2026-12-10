import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { oneParam, Query } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { limit } from '../ops/ops-limits';

const reason = z.string().trim().min(3).max(1000);
const SCENARIOS = ['new_build', 'expansion', 'hot_swap', 'cold_swap', 'relocation'] as const;
const RULES = ['applies', 'na', 'sla_not_measured', 'flag'] as const;
// 1093 (LS-6, 0.15.1093): the flag codes are the Settings list scope_flags; validated in the door and checked here for a clean 422
const FLAG_CODE = /^[a-z][a-z0-9_]{1,40}$/;

const ruleSchema = z.object({
  task_code: z.string().min(1).max(40),
  scenario: z.enum(SCENARIOS).nullable().default(null),
  rule: z.enum(RULES),
  flag_expr: z.string().regex(FLAG_CODE).nullable().default(null),
  reason: z.string().trim().min(3).max(500),
}).strict();
const putSchema = z.object({ reason, rules: z.array(ruleSchema).max(500) }).strict();
const applySchema = z.object({ reason }).strict();
const exceptionSchema = z.object({ task_code: z.string().min(1).max(40), reason, change_request_id: uuidSchema.nullable().optional() }).strict();
const revokeSchema = z.object({ reason }).strict();
// 5080 (D40): the three fixed E2E-B bounds, sent together
const e2eSchema = z.object({
  reason,
  items: z.array(z.object({
    sla_code: z.enum(['E2E-B1', 'E2E-B2', 'E2E-B3']),
    min_working_days: z.number().int().min(0).max(365),
    max_working_days: z.number().int().min(0).max(365),
  }).strict()).length(3),
}).strict();

type UserRef = { id: string; display_name: string; employee_id: string | null };

interface Applicability {
  site_id: string;
  delivery_scenario: string | null;
  rfi: { applies: boolean; master_rfi: boolean; differs: boolean };
  conflicts: { task_code: string; scenario: string; flag_expr: string; message: string }[];
  tasks: Record<string, unknown>[];
  exceptions: { id: string; approved_by: string | UserRef | null; revoked_by: string | UserRef | null; [k: string]: unknown }[];
}

/**
 * Scenario applicability (owner answers Q2, Q3, Q15; migration 0052), the Master SLA sheet column map (Q14) and the gate history (Q9).
 * The database decides every rule; writes go through the audited admin_* functions (owner sham_definer).
 */
@Injectable()
export class ScenarioService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  // ------------------------------------------------------------------ settings
  /** GET /settings/scope-flags (LS-6, 0.15.1093): the Settings-managed workflow scope flag list. */
  async scopeFlags(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'admin.settings');
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT scope_flags_json() AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/scope-flags */
  async putScopeFlags(ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const b = parse(z.object({
      reason,
      flags: z.array(z.object({
        code: z.string().regex(FLAG_CODE), label_en: z.string().trim().min(1).max(80), label_ar: z.string().trim().min(1).max(80).nullable().optional(),
        expr_cols: z.array(z.string()).max(6).optional(), is_active: z.boolean().optional(),
      }).strict()).max(40),
    }).strict(), raw);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_save_scope_flags(${JSON.stringify(b.flags)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }

  /** GET /settings/scenario-rules */
  async rules(auth: AuthContext): Promise<{ body: Record<string, unknown>; version: number }> {
    await this.access.requireModuleView(auth, 'admin.settings');
    const v = await this.db.tx.$queryRaw<{ version: number }[]>(Prisma.sql`SELECT version FROM scenario_rule_state`);
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT r.id::text AS id, r.task_code, r.scenario::text AS scenario, r.rule, r.flag_expr, r.reason, r.version, r.created_at
      FROM scenario_task_rules r WHERE r.is_active AND r.workflow_id = sla_workflow()
      ORDER BY r.task_code COLLATE "C", r.scenario NULLS FIRST, r.rule COLLATE "C"`);
    const version = v[0]?.version ?? 1;
    return { body: { version, items: rows }, version };
  }

  /** PUT /settings/scenario-rules (step-up): replaces the active list; rules reach a site's tasks when its applicability is applied. */
  async putRules(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<{ body: Record<string, unknown>; version: number }> {
    await this.access.requireAdmin('task_definitions', 'edit');
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_save_scenario_rules(${JSON.stringify(b.rules)}::jsonb, ${b.reason}::text, ${version}::int)`);
    return this.rules(auth);
  }

  /** GET /settings/sla-e2e-bounds (D40): the three fixed end-to-end CW bounds with their SLA sheet column. */
  async e2eBounds(auth: AuthContext): Promise<{ body: Record<string, unknown>; version: number }> {
    await this.access.requireModuleView(auth, 'admin.settings');
    const v = await this.db.tx.$queryRaw<{ version: number }[]>(Prisma.sql`SELECT version FROM sla_e2e_state`);
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT b.sla_code, c.name_en, c.from_to, c.applies_when, b.min_working_days, b.max_working_days, b.updated_at
      FROM sla_e2e_bounds b JOIN sla_master_columns c ON c.sla_code = b.sla_code ORDER BY b.sla_code COLLATE "C"`);
    const version = v[0]?.version ?? 1;
    return { body: { version, items: rows }, version };
  }

  /** PUT /settings/sla-e2e-bounds (step-up): saves the three bounds together; a site's evaluation reads them at once. */
  async putE2eBounds(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<{ body: Record<string, unknown>; version: number }> {
    await this.access.requireAdmin('task_definitions', 'edit');
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(e2eSchema, raw);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_save_sla_e2e_bounds(${JSON.stringify(b.items)}::jsonb, ${b.reason}::text, ${version}::int)`);
    return this.e2eBounds(auth);
  }

  /** GET /sites/{id}/sla-e2e (D40): the end-to-end CW evaluation of one site (variant, start, end, elapsed working days, bound, colour). */
  async siteE2e(auth: AuthContext, rawId: string): Promise<Record<string, unknown>> {
    const site = await this.site(rawId);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT sla_e2e_b(${site.id}::uuid) AS j`);
    return r[0]!.j;
  }

  /** GET /settings/sla-master-columns (Q14) */
  async masterColumns(auth: AuthContext): Promise<{ items: unknown[] }> {
    await this.access.requireModuleView(auth, 'admin.settings');
    const items = await this.db.tx.$queryRaw<unknown[]>(Prisma.sql`
      SELECT seq, master_column, sla_code, name_en, from_to, applies_when, task_code, flag_condition, inherited, note FROM sla_master_columns ORDER BY seq`);
    return { items };
  }

  // ------------------------------------------------------------------ sites
  private async site(rawId: string): Promise<{ id: string; region_id: number }> {
    const regions = await this.access.requireRegions('sites', 'view');
    const id = parse(uuidSchema, rawId);
    const rows = await this.db.tx.$queryRaw<{ id: string; region_id: number }[]>(Prisma.sql`
      SELECT id::text AS id, region_id FROM sites WHERE id = ${id}::uuid ${regions === null ? Prisma.empty : Prisma.sql`AND region_id = ANY(${regions}::int[])`}`);
    if (!rows[0]) throw problems.notFound('The site does not exist or is not visible to you.');
    return rows[0];
  }

  private async userRefs(ids: string[]): Promise<Map<string, UserRef>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.tx.$queryRaw<UserRef[]>(Prisma.sql`
      SELECT id::text AS id, display_name, nullif(btrim(employee_id), '') AS employee_id FROM users WHERE id = ANY(${ids}::uuid[])`);
    return new Map(rows.map((r) => [r.id, r]));
  }

  private async applicability(siteId: string): Promise<Applicability> {
    const rows = await this.db.tx.$queryRaw<{ a: Applicability }[]>(Prisma.sql`SELECT site_applicability(${siteId}::uuid) AS a`);
    const a = rows[0]!.a;
    const ids = [...new Set(a.exceptions.flatMap((e) => [e.approved_by, e.revoked_by]).filter((x): x is string => typeof x === 'string'))];
    const refs = await this.userRefs(ids);
    for (const e of a.exceptions) {
      e.approved_by = typeof e.approved_by === 'string' ? (refs.get(e.approved_by) ?? { id: e.approved_by, display_name: '', employee_id: null }) : null;
      e.revoked_by = typeof e.revoked_by === 'string' ? (refs.get(e.revoked_by) ?? { id: e.revoked_by, display_name: '', employee_id: null }) : null;
    }
    return a;
  }

  /** GET /sites/{site_id}/applicability */
  async get(auth: AuthContext, rawId: string): Promise<Applicability> {
    void auth;
    const s = await this.site(rawId);
    return this.applicability(s.id);
  }

  /** POST /sites/{site_id}/applicability/apply (step-up) */
  async apply(auth: AuthContext, rawId: string, raw: unknown): Promise<Record<string, unknown>> {
    const s = await this.site(rawId);
    const b = parse(applySchema, raw);
    await this.stepUp.require(auth);
    const r = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(Prisma.sql`SELECT admin_apply_applicability(${s.id}::uuid, ${b.reason}::text) AS r`);
    return { result: r[0]!.r, applicability: await this.applicability(s.id) };
  }

  /** POST /sites/{site_id}/scope-exceptions (step-up) */
  async addException(auth: AuthContext, rawId: string, raw: unknown): Promise<Applicability> {
    const s = await this.site(rawId);
    const b = parse(exceptionSchema, raw);
    await this.stepUp.require(auth);
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT admin_save_scope_exception(${s.id}::uuid, ${b.task_code}::text, ${b.change_request_id ?? null}::uuid, ${b.reason}::text)`);
    return this.applicability(s.id);
  }

  /** POST /sites/{site_id}/scope-exceptions/{exception_id}/revoke (step-up) */
  async revokeException(auth: AuthContext, rawId: string, rawEx: string, raw: unknown): Promise<Applicability> {
    const s = await this.site(rawId);
    const ex = parse(uuidSchema, rawEx);
    const b = parse(revokeSchema, raw);
    const own = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text AS id FROM site_scope_exceptions WHERE id = ${ex}::uuid AND site_id = ${s.id}::uuid`);
    if (!own[0]) throw problems.notFound('The exception does not exist on this site.');
    await this.stepUp.require(auth);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_revoke_scope_exception(${ex}::uuid, ${b.reason}::text)::text AS done`);
    return this.applicability(s.id);
  }

  /** GET /sites/{site_id}/gate-events (Q9): the gate history, newest first. */
  async gateEvents(auth: AuthContext, rawId: string, q: Query): Promise<{ items: unknown[] }> {
    void auth;
    const s = await this.site(rawId);
    const gate = oneParam(q, 'gate_code');
    if (gate !== undefined && !/^G[0-9]{1,2}$/.test(gate)) throw problems.validation([{ path: '/gate_code', code: 'invalid', message: 'gate_code is a gate code such as G4.' }]);
    const items = await this.db.tx.$queryRaw<unknown[]>(Prisma.sql`
      SELECT e.id::text AS id, e.gate_code, e.event, e.status, e.gate_date::text AS gate_date, e.previous_date::text AS previous_date, e.shifted, e.cause, e.at
      FROM site_gate_events e WHERE e.site_id = ${s.id}::uuid ${gate ? Prisma.sql`AND e.gate_code = ${gate}` : Prisma.empty}
      ORDER BY e.id DESC LIMIT ${limit('scenario.gate_events_max')}`);
    return { items };
  }
}
