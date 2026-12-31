import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import { assuranceCoverage, assuranceErrors, decisionErrors, evidencePackCheck, gateAnalytics } from "./gate-assurance.rules";
import { appraise, businessCaseHealth, compareWorkforceScenarios, goalAlignmentScore, readinessGate, reprioritize, workforceGaps,
  type BusinessCaseInput, type Cashflow, type GoalLinks, type ReadinessAssessment, type WorkforceRow } from "./pmo-governance.rules";
import type { AssuranceRecord, DecisionRecord } from "./gate-assurance.rules";
import { mayWrite, ownershipErrors, resolveOwner } from "./ownership.rules";
import { AUTHORITY_DECISION_KINDS, authorityMatrixErrors, mergeAuthorityMatrix, resolveAuthority, type AuthorityMatrix } from "./authority-matrix.rules";

const uuid = z.string().uuid();
const reason = z.string().trim().min(3).max(1000);
const settingsBody = z.object({ reason, enabled: z.boolean(), discount_rate_pct: z.number().min(0).max(50),
  cost_of_delay_per_week_pct: z.number().min(0).max(20), readiness_require_all: z.boolean(),
  workforce: z.object({ horizon_periods: z.number().int().min(1).max(24), target_utilisation_pct: z.number().min(1).max(100),
    overload_pct: z.number().min(50).max(200), contractor_share_cap_pct: z.number().min(0).max(100), succession_cover_min: z.number().int().min(0).max(5) }).strict(),
  reprioritization: z.object({ require_human_approval: z.boolean(), min_score_delta: z.number().min(0).max(100) }).strict(),
  business_case: z.object({ leakage_warn_pct: z.number().min(0).max(100), pir_due_days: z.number().int().min(1).max(1095) }).strict(),
  authority_matrix: z.object({ enabled: z.boolean(), rows: z.array(z.object({
    kind: z.enum(AUTHORITY_DECISION_KINDS), approver_roles: z.array(z.string().trim().min(1).max(60)).max(20),
    recommender_roles: z.array(z.string().trim().min(1).max(60)).max(20), notify_roles: z.array(z.string().trim().min(1).max(60)).max(20),
    max_amount: z.number().min(0).nullable(), currency: z.string().trim().regex(/^[A-Z]{3}$/).nullable(),
    max_schedule_days: z.number().min(0).max(3650).nullable(), tolerance_pct: z.number().min(0).max(100),
    always_committee: z.boolean() }).strict()).max(30) }).strict().optional() }).strict();
const cashflow = z.object({ period: z.number().int().min(0).max(50), amount: z.number() }).strict();
const businessCaseBody = z.object({ reason, code: z.string().trim().min(1).max(60), title_en: z.string().trim().min(1).max(200),
  title_ar: z.string().trim().max(200).nullable().optional(), project_id: uuid.nullable().optional(), goal_id: uuid.nullable().optional(),
  funding_source_id: uuid.nullable().optional(), currency: z.string().trim().regex(/^[A-Z]{3}$/).default("LYD"),
  cashflows: z.array(cashflow).max(100).default([]), planned_benefit: z.number().min(0).default(0), realized_benefit: z.number().min(0).default(0),
  planned_cost: z.number().min(0).default(0), actual_cost: z.number().min(0).default(0), weekly_benefit: z.number().min(0).default(0),
  delay_weeks: z.number().min(0).max(520).default(0), completed_on: z.string().date().nullable().optional(),
  pir_completed_on: z.string().date().nullable().optional() }).strict();
const readinessBody = z.object({ reason, project_id: uuid.nullable().optional(), site_id: uuid.nullable().optional(),
  subject_key: z.string().trim().min(1).max(120), checks: z.object({ grid_power: z.boolean().optional(), optical_fiber: z.boolean().optional(),
    materials: z.boolean().optional(), permits: z.boolean().optional() }).strict(),
  evidence_links: z.array(z.string().trim().min(1).max(500)).max(50).default([]) }).strict();
const assuranceBody = z.object({ reason, gate_key: z.string().trim().min(1).max(80), criterion_key: z.string().trim().min(1).max(80),
  project_id: uuid.nullable().optional(), submitted_by: uuid, assured_by: uuid.nullable().optional(), assured_at: z.string().date().nullable().optional(),
  outcome: z.enum(["assured", "assured_with_conditions", "not_assured"]).nullable().optional(), conditions: z.string().trim().max(2000).nullable().optional() }).strict();
const decisionBody = z.object({ reason, kind: z.enum(["gate", "waiver", "reprioritization", "investment", "other"]),
  subject_key: z.string().trim().min(1).max(120), project_id: uuid.nullable().optional(),
  outcome: z.enum(["approved", "approved_with_conditions", "rejected", "deferred"]), rationale: z.string().trim().min(10).max(4000),
  evidence_links: z.array(z.string().trim().min(1).max(500)).max(50).default([]), conditions: z.string().trim().max(2000).nullable().optional(),
  amount: z.number().min(0).nullable().optional(), currency: z.string().trim().regex(/^[A-Z]{3}$/).nullable().optional(),
  schedule_delta_days: z.number().min(0).max(3650).nullable().optional() }).strict();
const workforceBody = z.object({ reason, scenario: z.string().trim().min(1).max(60).default("base"), rows: z.array(z.object({
  skill: z.string().trim().min(1).max(80), period: z.string().regex(/^\d{4}-\d{2}$/), demand_fte: z.number().min(0), supply_fte: z.number().min(0),
  contractor_fte: z.number().min(0), skill_level: z.number().min(0).max(5).nullable().optional(), required_level: z.number().min(0).max(5).nullable().optional(),
  successors: z.number().int().min(0).nullable().optional(), critical_roles: z.number().int().min(0).nullable().optional() }).strict()).max(500) }).strict();
const reprioritizeBody = z.object({ reason, trigger: z.enum(["funding", "risk", "strategy"]), candidates: z.array(z.object({
  project_key: z.string().trim().min(1).max(120), current_rank: z.number().int().min(1), value_score: z.number().min(0).max(100),
  risk_score: z.number().min(0).max(100), strategy_score: z.number().min(0).max(100), funding_available: z.boolean() }).strict()).min(1).max(500) }).strict();
type GovernanceSettings = Omit<z.infer<typeof settingsBody>, "reason">;
interface BusinessCaseRow extends BusinessCaseInput {
  cashflows?: Cashflow[]; weekly_benefit?: number; delay_weeks?: number;
  [key: string]: unknown;
}
interface ReadinessRow extends ReadinessAssessment { [key: string]: unknown }
interface WorkforceDbRow extends WorkforceRow { scenario: string; [key: string]: unknown }
interface GoalRow extends GoalLinks { [key: string]: unknown }
type JsonRow = Record<string, unknown>;
const decideBody = z.object({ reason, decision: z.enum(["approved", "rejected"]), note: z.string().trim().max(2000).optional() }).strict();

/** PMO governance wiring (11720): settings off by default; writes are admin.settings edit + reason + audited in the DB doors. */
@Injectable()
export class PmoGovernanceService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService) {}
  private async one<T>(sql: Prisma.Sql): Promise<T> { return this.door.rawDoorResult<T>(sql); }
  private async authorityMatrix(): Promise<AuthorityMatrix> {
    const stored = await this.one<Partial<AuthorityMatrix> | null>(
      Prisma.sql`SELECT (SELECT value FROM public.settings WHERE key = 'governance.authority_matrix') AS result`);
    return mergeAuthorityMatrix(stored);
  }
  private async settingsRaw() {
    const raw = await this.one<{ settings: GovernanceSettings; version: number }>(Prisma.sql`SELECT pmo_governance_settings_json() AS result`);
    return { ...raw, settings: { ...raw.settings, authority_matrix: await this.authorityMatrix() } };
  }
  async getSettings(auth: AuthContext) { await this.access.requireModuleView(auth, "dashboard"); return this.settingsRaw(); }
  async putSettings(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    // Single-owner registry (PMO8-20261214-05): governance routing has exactly
    // one writer, this module; a second writer claim is an error, never a fork.
    const ownership = ownershipErrors([{ concern: "governance_routing", module: "pmo-governance", access: "write" }]);
    if (ownership.length || !mayWrite("governance_routing", "pmo-governance")) {
      throw new ProblemException(409, "conflict", { detail: `governance_routing is owned by ${resolveOwner("governance_routing")}.` });
    }
    const version = parseIfMatch(ifMatch); const { reason: r, authority_matrix, ...cfg } = parse(settingsBody, raw);
    if (authority_matrix) {
      const matrix = mergeAuthorityMatrix(authority_matrix);
      const errors = authorityMatrixErrors(matrix);
      if (errors.length) throw new ProblemException(422, "validation_failed", { detail: errors.join(", ") });
      // One write door: the matrix lives only in the settings engine key.
      await this.one(Prisma.sql`SELECT admin_save_setting('governance.authority_matrix'::text, 'global'::text,
        ${null}::text, ${null}::uuid, ${null}::text, ${JSON.stringify(matrix)}::jsonb, ${r}::text, ${null}::int) AS result`);
    }
    return this.one(Prisma.sql`SELECT admin_save_pmo_governance_settings(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS result`);
  }
  /** PMO-14: governance writes need a PMO approve/edit right (dashboard
   * approve or edit grant, or admin.settings edit) — a PMO manager no
   * longer needs admin.settings. Separation of duties stays in the rules. */
  private async requirePmoWrite(auth: AuthContext) {
    if (await this.access.isAdmin("admin.settings", "edit")) return;
    if (await this.access.hasGrant(auth, "dashboard", "approve")) return;
    if (await this.access.hasGrant(auth, "dashboard", "edit")) return;
    throw new ProblemException(403, "action_forbidden",
      { detail: "You need a PMO approve/edit right (dashboard approve/edit) for governance writes." });
  }
  private async requireEnabled() {
    const s = await this.settingsRaw();
    if (!s.settings.enabled) throw new ProblemException(404, "not_found", { detail: "PMO governance is off." });
    return s.settings;
  }
  /** PMO-13 test-a-decision: resolve one kind/amount against the matrix. */
  /** DOM-14: matrix with per-row active approver counts + live role catalogue. */
  async authorityMatrixDoor(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.one(Prisma.sql`SELECT authority_matrix_json() AS result`);
  }
  async authorityRoute(auth: AuthContext, kind: string, amount?: string, currency?: string) {
    await this.access.requireModuleView(auth, "dashboard");
    const amt = amount === undefined || amount === "" ? null
      : parse(z.coerce.number().min(0), amount);
    return resolveAuthority(await this.authorityMatrix(),
      { kind, amount: amt, currency: currency ?? null, schedule_delta_days: null });
  }
  /** GET /pmo/governance/owner-map (PMO-14, 202612310606): one owner per subject. */
  async ownerMap(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const rows = await this.one<JsonRow[]>(Prisma.sql`SELECT pmo_governance_owner_map_json() AS result`);
    return rows[0]?.result ?? { items: [] };
  }

  async listBusinessCases(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard"); const cfg = await this.requireEnabled();
    const rows = await this.one<BusinessCaseRow[]>(Prisma.sql`SELECT pmo_business_cases_json() AS result`);
    const today = new Date().toISOString().slice(0, 10);
    return { items: rows.map((b) => ({ ...b, appraisal: appraise(b.cashflows ?? [], cfg.discount_rate_pct, b.weekly_benefit ?? 0, b.delay_weeks ?? 0),
      health: businessCaseHealth({ ...b, today }, cfg.business_case) })) };
  }
  async saveBusinessCase(_auth: AuthContext, raw: unknown) {
    await this.requirePmoWrite(_auth); await this.requireEnabled();
    const b = parse(businessCaseBody, raw);
    return this.one(Prisma.sql`SELECT pmo_business_case_save(${JSON.stringify(b)}::jsonb) AS result`);
  }
  async appraiseOnly(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard"); const cfg = await this.requireEnabled();
    const b = parse(z.object({ cashflows: z.array(cashflow).max(100), weekly_benefit: z.number().min(0).default(0), delay_weeks: z.number().min(0).default(0) }).strict(), raw);
    return appraise(b.cashflows, cfg.discount_rate_pct, b.weekly_benefit, b.delay_weeks);
  }
  async listReadiness(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard"); const cfg = await this.requireEnabled();
    const rows = await this.one<ReadinessRow[]>(Prisma.sql`SELECT pmo_readiness_json() AS result`);
    return { items: rows.map((r) => ({ ...r, gate: readinessGate({ checks: r.checks ?? {}, evidence_links: r.evidence_links }, cfg.readiness_require_all) })) };
  }
  async saveReadiness(_auth: AuthContext, raw: unknown) {
    await this.requirePmoWrite(_auth); const cfg = await this.requireEnabled();
    const b = parse(readinessBody, raw);
    const saved = await this.one<JsonRow>(Prisma.sql`SELECT pmo_readiness_save(${JSON.stringify(b)}::jsonb) AS result`);
    return { ...saved, gate: readinessGate(b, cfg.readiness_require_all) };
  }
  async listAssurance(auth: AuthContext, gateKey?: string) {
    await this.access.requireModuleView(auth, "dashboard"); await this.requireEnabled();
    const rows = await this.one<AssuranceRecord[]>(Prisma.sql`SELECT pmo_gate_assurance_json(${gateKey ?? null}::text) AS result`);
    const today = new Date().toISOString().slice(0, 10);
    return { items: rows, coverage: assuranceCoverage(rows, today) };
  }
  async saveAssurance(_auth: AuthContext, raw: unknown) {
    await this.requirePmoWrite(_auth); await this.requireEnabled();
    const b = parse(assuranceBody, raw);
    const errors = assuranceErrors({ ...b, assured_by: b.assured_by ?? null, assured_at: b.assured_at ?? null, outcome: b.outcome ?? null, conditions: b.conditions ?? null });
    if (errors.length) throw new ProblemException(422, "validation_failed", { detail: errors.join(", ") });
    return this.one(Prisma.sql`SELECT pmo_gate_assurance_save(${JSON.stringify(b)}::jsonb) AS result`);
  }
  async listDecisions(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard"); await this.requireEnabled();
    const rows = await this.one<Array<DecisionRecord & { evidence_links?: string[] }>>(Prisma.sql`SELECT pmo_decision_register_json() AS result`);
    const evidence = rows.flatMap((d) => (d.evidence_links ?? []).map((link: string) => ({ key: link, required: true, present: true, hash: link.includes("#") ? (link.split("#")[1] ?? null) : null })));
    return { items: rows, analytics: gateAnalytics(rows), evidence_pack: evidencePackCheck(evidence) };
  }
  async saveDecision(auth: AuthContext, raw: unknown) {
    await this.requirePmoWrite(auth); await this.requireEnabled();
    const b = parse(decisionBody, raw);
    const errors = decisionErrors({ id: "", decided_by: auth.user.id, decided_at: new Date().toISOString(), ...b, conditions: b.conditions ?? null });
    if (errors.length) throw new ProblemException(422, "validation_failed", { detail: errors.join(", ") });
    const authority = resolveAuthority(await this.authorityMatrix(),
      { kind: b.kind, amount: b.amount ?? null, currency: b.currency ?? null, schedule_delta_days: b.schedule_delta_days ?? null });
    if (authority.enabled && authority.route === "steering_committee"
      && (b.outcome === "approved" || b.outcome === "approved_with_conditions")) {
      throw new ProblemException(422, "validation_failed",
        { detail: `${b.kind} exceeds PMO tolerance (${authority.reasons.join(", ")}); approver roles: ${authority.approver_roles.join(", ")}.` });
    }
    const saved = await this.one<JsonRow>(Prisma.sql`SELECT pmo_decision_register_save(${JSON.stringify(b)}::jsonb) AS result`);
    return { ...saved, authority };
  }
  async workforce(auth: AuthContext, scenario?: string) {
    await this.access.requireModuleView(auth, "dashboard"); const cfg = await this.requireEnabled();
    const rows = await this.one<WorkforceDbRow[]>(Prisma.sql`SELECT pmo_workforce_json(${scenario ?? null}::text) AS result`);
    const byScenario = new Map<string, WorkforceDbRow[]>();
    for (const r of rows) byScenario.set(r.scenario, [...(byScenario.get(r.scenario) ?? []), r]);
    return { items: workforceGaps(rows, cfg.workforce),
      scenarios: compareWorkforceScenarios([...byScenario.entries()].map(([name, rs]) => ({ name, rows: rs }))) };
  }
  async saveWorkforce(_auth: AuthContext, raw: unknown) {
    await this.requirePmoWrite(_auth); await this.requireEnabled();
    const b = parse(workforceBody, raw);
    return this.one(Prisma.sql`SELECT pmo_workforce_save(${JSON.stringify(b)}::jsonb) AS result`);
  }
  async goalsAlignment(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard"); await this.requireEnabled();
    const rows = await this.one<GoalRow[]>(Prisma.sql`SELECT pmo_goals_alignment_json() AS result`);
    return { items: rows.map((g) => ({ ...g, alignment: goalAlignmentScore(g) })) };
  }
  async proposeReprioritization(_auth: AuthContext, raw: unknown) {
    await this.requirePmoWrite(_auth); const cfg = await this.requireEnabled();
    const b = parse(reprioritizeBody, raw);
    const proposal = reprioritize(b.candidates, b.trigger, cfg.reprioritization);
    const saved = await this.one<JsonRow>(Prisma.sql`SELECT pmo_reprioritization_save(${JSON.stringify({ ...b, proposal })}::jsonb) AS result`);
    return { ...saved, proposal };
  }
  async listReprioritization(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard"); await this.requireEnabled();
    return { items: await this.one<JsonRow[]>(Prisma.sql`SELECT pmo_reprioritization_json() AS result`) };
  }
  async decideReprioritization(_auth: AuthContext, id: string, raw: unknown) {
    await this.requirePmoWrite(_auth); await this.requireEnabled();
    const b = parse(decideBody, raw); const pid = parse(uuid, id);
    return this.one(Prisma.sql`SELECT pmo_reprioritization_decide(${pid}::uuid, ${JSON.stringify(b)}::jsonb) AS result`);
  }
}
