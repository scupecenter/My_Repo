import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { AccessService, DbService, PmoDoorService, StepUpService } from '../platform/pmo-door.service';
import {
  aiBusinessCaseDraftProposal, assessBusinessCaseChange, benefitMeasureErrors, benefitRealizationDashboard,
  businessCaseEconomics, businessCaseErrors, optionEconomics, charterMandateView, feasibilityErrors, findDuplicateCases,
  gateReaffirmationErrors, gateReviewVerdict, initiationErrors, leakageByCause,
  pirState, pmoDashboardSummary, sensitivityAnalysis, sustainabilityEthicsVerdict,
  toleranceFinancialVerdict, BUSINESS_CASE_CONSUMPTION_CONTRACT,
  type BenefitMeasure, type BusinessCaseOption, type EthicsReview, type Initiation,
  type SustainabilityMetric,
} from './business-case.rules';
import {
  aiDraftDiff, aiDraftErrors, aiDraftFingerprint, aiDraftTransitionErrors,
  type AiDraft, type AiDraftStatus,
} from './ai-draft.rules';
import { benefitException, evaluateException, exceptionReportErrors, EXCEPTION_BENEFIT_SETTINGS } from './exception-benefit.rules';

const reason = z.string().trim().min(3).max(1000);
const money = z.number().min(0).max(1_000_000_000_000);
const cashFlow = z.object({
  year_offset: z.number().min(0).max(30), cost: money, benefit: money,
}).strict();
const option = z.object({
  key: z.string().trim().min(1).max(60),
  is_do_nothing: z.boolean(),
  cost: money, benefit: money,
  cash_flows: z.array(cashFlow).max(31).optional(),
}).strict();
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const benefitLine = z.object({
  key: z.string().trim().min(1).max(120),
  planned: z.number().min(-1_000_000_000_000).max(1_000_000_000_000),
  realised: z.number().min(-1_000_000_000_000).max(1_000_000_000_000),
  cause: z.enum(['delay', 'scope_cut', 'adoption', 'measurement', 'other']).nullable(),
  measure: z.string().trim().max(200).optional(),
  unit: z.string().trim().max(40).optional(),
  baseline_value: z.number().nullable().optional(),
  baseline_date: dateOnly.nullable().optional(),
  target_value: z.number().nullable().optional(),
  target_date: dateOnly.nullable().optional(),
  owner_id: uuidSchema.nullable().optional(),
  source: z.string().trim().max(500).optional(),
}).strict();
const assumption = z.object({
  key: z.string().trim().min(1).max(80), text: z.string().trim().min(3).max(1000),
  owner_id: uuidSchema.nullable().optional(), validate_by: dateOnly.nullable().optional(),
  status: z.enum(['open', 'validated', 'invalidated']).optional(),
}).strict();
const funding = z.object({
  source: z.string().trim().min(3).max(200), amount: money,
  currency: z.string().regex(/^[A-Z]{3}$/), secured: z.boolean(),
  tranche: z.string().trim().max(120).nullable().optional(),
  available_from: dateOnly.nullable().optional(),
}).strict();
const feasibility = z.object({
  dimension: z.enum(['technical', 'commercial', 'financial', 'operational', 'legal', 'environmental', 'schedule']),
  verdict: z.enum(['feasible', 'feasible_with_conditions', 'not_feasible', 'not_assessed']),
  evidence: z.string().trim().max(1000), conditions: z.string().trim().max(1000).nullable().optional(),
  assessed_by: uuidSchema.nullable().optional(), assessed_at: dateOnly.nullable().optional(),
}).strict();
const sustainabilityMetric = z.object({
  key: z.string().trim().min(1).max(80),
  value: z.number().min(-1_000_000_000_000).max(1_000_000_000_000).nullable(),
  unit: z.string().trim().max(40),
  source: z.string().trim().max(500),
  decision: z.string().trim().max(500),
  baseline: z.number().nullable().optional(),
  target: z.number().nullable().optional(),
  owner_id: uuidSchema.nullable().optional(),
  target_date: dateOnly.nullable().optional(),
  review_date: dateOnly.nullable().optional(),
  evidence_ref: z.string().trim().max(500).nullable().optional(),
  status: z.enum(['planned', 'on_track', 'at_risk', 'achieved', 'missed']).optional(),
  category: z.enum(['environmental', 'social', 'governance', 'supplier']).optional(),
  threshold: z.number().nullable().optional(),
  direction: z.enum(['at_most', 'at_least']).optional(),
  supplier_criterion: z.string().trim().max(500).optional(),
  lifecycle_stage: z.enum(['initiation', 'design', 'build', 'operate', 'decommission']).optional(),
  impact_direction: z.enum(['positive', 'negative', 'neutral']).optional(),
  measurement_method: z.string().trim().max(500).optional(),
  factor_ref: z.string().trim().max(500).nullable().optional(),
  period: z.string().trim().max(60).nullable().optional(),
}).strict();
const ethicsReview = z.object({
  status: z.enum(['not_started', 'in_review', 'cleared', 'blocked']),
  reviewer_id: uuidSchema.nullable(),
  conflicts_declared: z.boolean(),
  decision: z.string().trim().max(1000),
  declaration_due_date: dateOnly.nullable().optional(),
  code_of_conduct_ack: z.boolean().optional(),
  code_of_conduct: z.object({
    version: z.string().trim().min(1).max(60),
    effective_date: dateOnly.nullable().optional(),
    owner_id: uuidSchema.nullable().optional(),
    document_ref: z.string().trim().max(500).nullable().optional(),
  }).strict().nullable().optional(),
  declarations: z.array(z.object({
    person_id: uuidSchema, role: z.string().trim().min(1).max(120),
    code_version: z.string().trim().min(1).max(60),
    declared_at: dateOnly.nullable().optional(), due_date: dateOnly,
    next_due_date: dateOnly.nullable().optional(),
    conflict_status: z.enum(['none', 'declared']),
    evidence_ref: z.string().trim().max(500).nullable().optional(),
  }).strict()).max(500).optional(),
  conflicts: z.array(z.object({
    id: z.string().trim().min(1).max(80), person_id: uuidSchema,
    related_party_type: z.enum(['supplier', 'user', 'organisation']),
    related_party_id: uuidSchema.nullable().optional(),
    related_party_ref: z.string().trim().max(300).nullable().optional(),
    description: z.string().trim().min(3).max(1000), declared: z.boolean(),
    discovered_via: z.string().trim().max(300).nullable().optional(),
    severity: z.enum(['low', 'medium', 'high', 'critical']),
    owner_id: uuidSchema.nullable().optional(),
    status: z.enum(['open', 'escalated', 'mitigated', 'closed']),
    escalated_to_id: uuidSchema.nullable().optional(),
    escalated_at: dateOnly.nullable().optional(),
    due_date: dateOnly.nullable().optional(),
    decision: z.string().trim().max(1000).nullable().optional(),
  }).strict()).max(500).optional(),
  supplier_criteria: z.array(z.object({
    key: z.string().trim().min(1).max(80), label: z.string().trim().min(1).max(200),
    category: z.enum(['environmental', 'social', 'governance', 'supplier']),
    weight: z.number().min(0).max(100), threshold: z.number().nullable().optional(),
    unit: z.string().trim().max(40).nullable().optional(),
    method: z.string().trim().min(3).max(500), required: z.boolean().optional(),
  }).strict()).max(100).optional(),
  supplier_assessments: z.array(z.object({
    supplier_id: uuidSchema, criterion_key: z.string().trim().min(1).max(80),
    score: z.number().nullable().optional(),
    verdict: z.enum(['pass', 'conditional', 'fail', 'not_assessed']),
    assessed_by: uuidSchema.nullable().optional(),
    assessed_at: dateOnly.nullable().optional(),
    evidence_ref: z.string().trim().max(500).nullable().optional(),
    valid_until: dateOnly.nullable().optional(),
  }).strict()).max(1000).optional(),
  escalation_owner_id: uuidSchema.nullable().optional(),
}).strict();
const sponsor = z.object({
  user_id: uuidSchema, lead: z.boolean(), deputy_id: uuidSchema.nullable().optional(),
}).strict();
const initiation = z.object({
  problem_statement: z.string().trim().max(4000).optional(),
  opportunity: z.string().trim().max(4000).optional(),
  assumptions: z.array(z.object({
    key: z.string().trim().min(1).max(80), text: z.string().trim().max(1000),
    source: z.string().trim().max(500), owner_role: z.string().trim().max(60),
  }).strict()).max(50).optional(),
  sponsors: z.array(sponsor).max(20).optional(),
  charter: z.object({
    purpose: z.string().trim().max(2000), scope_in: z.string().trim().max(2000),
    scope_out: z.string().trim().max(2000).optional(),
    governance: z.string().trim().max(2000).optional(),
    mandate: z.string().trim().max(2000),
    executive_id: uuidSchema.nullable(), senior_user_id: uuidSchema.nullable(),
    senior_supplier_id: uuidSchema.nullable(), pm_id: uuidSchema.nullable(),
    board_quorum: z.number().int().min(1).max(50).nullable().optional(),
    tolerances: z.object({
      cost_pct: z.number().min(0).max(100), time_pct: z.number().min(0).max(100),
      benefit_pct: z.number().min(0).max(100), risk_pct: z.number().min(0).max(100),
    }).strict(),
    financial: z.object({
      budget_cap: money, contingency_pct: z.number().min(0).max(100),
      approval_limit: money, currency: z.string().trim().min(1).max(10),
    }).strict(),
    delegation: z.object({
      delegate_id: uuidSchema, scope: z.string().trim().max(1000),
      expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    }).strict().nullable().optional(),
    signed_by_sponsor: z.boolean().optional(),
    signed_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  }).strict().nullable().optional(),
}).strict();

const saveSchema = z.object({
  reason,
  project_id: uuidSchema.nullable().optional(),
  portfolio_code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/).nullable().optional(),
  title_en: z.string().trim().min(1).max(200),
  title_ar: z.string().trim().max(200).nullable().optional(),
  options: z.array(option).max(12),
  recommended_key: z.string().trim().max(60).nullable().optional(),
  risks: z.array(z.string().trim().min(1).max(500)).max(50),
  rationale: z.string().trim().max(4000),
  benefit_lines: z.array(benefitLine).max(100).optional(),
  assumptions: z.array(assumption).max(100).optional(),
  funding: funding.nullable().optional(),
  feasibility: z.array(feasibility).max(20).optional(),
  sustainability_metrics: z.array(sustainabilityMetric).max(50).optional(),
  ethics_review: ethicsReview.nullable().optional(),
  initiation: initiation.nullable().optional(),
  go_live_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
}).strict();
const decideSchema = z.object({
  reason,
  action: z.enum(['submit', 'approve', 'reject', 'pir_close', 'change_request', 'gate_reaffirm']),
  reference: z.string().trim().max(120).nullable().optional(),
  gate: z.string().trim().max(120).nullable().optional(),
  gate_decision: z.enum(['reaffirmed', 'rejected', 'deferred']).nullable().optional(),
  proposed: z.object({
    recommended_key: z.string().trim().max(60).nullable().optional(),
    options: z.array(option).max(12), funding: funding.nullable().optional(),
  }).strict().nullable().optional(),
  go_live_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  pir_closed_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  pir_lessons: z.string().trim().max(4000).nullable().optional(),
  pir_verdict: z.enum(['realised', 'partially_realised', 'not_realised']).nullable().optional(),
  // Optional exception report judged on this same door before the decide
  // door is asked; an incomplete report is refused, never stored as-is.
  exception_report: z.object({
    cause: z.string().trim().max(4000), impact: z.string().trim().max(4000),
    options: z.array(z.string().trim().min(1).max(1000)).max(20),
    recommendation: z.string().trim().max(4000),
    benefit_impact: z.string().trim().max(4000),
    decision_needed_by: dateOnly.nullable(),
  }).strict().nullable().optional(),
}).strict();
/** Settings are never taken from a case request: the stored pmo.business_case
 * setting decides, saved only through the guarded settings door. */
const settingsSchema = z.object({
  reason, enabled: z.boolean(),
  pir_due_days_after_go_live: z.number().int().min(1).max(1095),
  leakage_warn_pct: z.number().min(0).max(100),
  require_options: z.boolean(), require_do_nothing_option: z.boolean(),
  discount_rate_pct: z.number().min(0).max(100),
  hurdle_rate_pct: z.number().min(0).max(100),
  cost_of_delay_months: z.number().int().min(0).max(60),
  require_economics_clear_hurdle: z.boolean(),
  require_sustainability: z.boolean().optional(),
  require_ethics_review: z.boolean().optional(),
  require_code_of_conduct: z.boolean().optional(),
  require_declarations: z.boolean().optional(),
  require_supplier_criteria: z.boolean().optional(),
  require_esg_classification: z.boolean().optional(),
  declaration_cadence_months: z.number().int().min(1).max(60).optional(),
  declaration_overdue_grace_days: z.number().int().min(0).max(365).optional(),
  declaration_min_rate_pct: z.number().min(0).max(100).optional(),
  supplier_min_coverage_pct: z.number().min(0).max(100).optional(),
  conflict_escalation_days: z.number().int().min(0).max(365).optional(),
  esg_review_cadence_months: z.number().int().min(1).max(36).optional(),
  code_of_conduct_version: z.string().trim().max(60).optional(),
  // in_app + email are the notification rows this producer can emit;
  // sms/whatsapp follow the unified notification policy and user prefs.
  ethics_notify_channels: z.array(z.enum(['in_app', 'email'])).min(1).max(2).optional(),
  require_esg_categories: z.array(z.enum(['environmental', 'social', 'governance', 'supplier'])).max(4).optional(),
  conflict_escalation_severities: z.array(z.enum(['low', 'medium', 'high', 'critical'])).min(1).max(4).optional(),
  require_feasibility: z.boolean().optional(),
  require_funding: z.boolean().optional(),
  change_materiality_pct: z.number().min(0).max(100).optional(),
  require_charter_mandate: z.boolean().optional(),
  require_assumptions: z.boolean().optional(),
  sensitivity_pct: z.number().min(0).max(100).optional(),
  benefit_review_cadence_months: z.number().int().min(1).max(36).optional(),
}).strict();
const aiDraftSchema = z.object({
  reason,
  kind: z.enum(['business_case', 'plan', 'document']),
  place: z.string().trim().min(3).max(500),
  target_ref: z.string().trim().max(500).nullable().optional(),
  values: z.record(z.string(), z.unknown()),
  current_values: z.record(z.string(), z.unknown()).optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  relations: z.array(z.object({ type: z.string().trim().min(1).max(80),
    ref: z.string().trim().min(3).max(500) }).strict()).max(50).optional(),
  owner_id: uuidSchema,
  due_date: dateOnly.nullable().optional(),
  evidence: z.array(z.string().trim().min(3).max(500)).max(50).optional(),
  sources: z.array(z.object({ ref: z.string().trim().min(3).max(500),
    title: z.string().trim().max(300).optional(),
    read_at: z.string().trim().max(60).optional() }).strict()).min(1).max(100),
  context_refs: z.array(z.string().trim().min(3).max(500)).min(1).max(100),
  idempotency_key: z.string().trim().min(8).max(160),
}).strict();
const aiDraftDecideSchema = z.object({
  reason,
  action: z.enum(['submit_review', 'approve', 'reject', 'apply', 'undo']),
}).strict();

type Json = Record<string, unknown>;

/**
 * Unified business case per investment, value economics, benefits leakage
 * and post-implementation review (P1 points 15 + 24, migration 11624) over
 * the benefits register this carrier owns. The database doors decide
 * completeness, transitions, the approver-never-creator rule and audit;
 * economics/leakage/PIR verdicts come from the one rules module judged with
 * the stored settings only. Off by default.
 */
@Injectable()
export class PmoBusinessCaseService extends PmoDoorService {
  constructor(
    db: DbService,
    access: AccessService,
    stepUp: StepUpService,
  ) {
    super(db, access, stepUp);
  }

  private async one<T>(q: Prisma.Sql): Promise<T> {
    const r = await this.db.tx.$queryRaw<{ j: T }[]>(q);
    return r[0]!.j;
  }

  private async requireRead(auth: AuthContext): Promise<void> {
    if (await this.access.hasGrant(auth, 'admin.settings', 'view')) return;
    await this.access.requireModuleView(auth, 'benefits_realization');
  }

  /** Economics, leakage and PIR verdicts attached to one stored case. */
  private enrich(row: Json): Json {
    const settings = (row.settings ?? {}) as Json;
    const cfg = {
      discount_rate_pct: Number(settings.discount_rate_pct ?? 8),
      hurdle_rate_pct: Number(settings.hurdle_rate_pct ?? 10),
      cost_of_delay_months: Number(settings.cost_of_delay_months ?? 6),
    };
    const options = (row.options ?? []) as BusinessCaseOption[];
    const economics = businessCaseEconomics(
      { options, recommended_key: (row.recommended_key as string | null) ?? null, risks: [], rationale: '' }, cfg);
    const benefitLines = (row.benefit_lines ?? []) as BenefitMeasure[];
    const leakage = leakageByCause(benefitLines, Number(settings.leakage_warn_pct ?? 20));
    const benefit_dashboard = benefitRealizationDashboard(benefitLines);
    // Manage-by-exception over the benefits register (PMO8-20261214-04): a
    // benefit shortfall warns past the warn line and is an exception past the
    // exception line, owned by the benefit owner; nothing auto-approves.
    const benefit_exception_items = benefitLines.map((l) => ({
      key: l.key,
      ...benefitException({
        planned: l.target_value ?? l.planned,
        forecast_realised: l.realised,
        owner_id: l.owner_id ?? null,
      }),
    }));
    const benefit_exception = {
      settings: EXCEPTION_BENEFIT_SETTINGS,
      status: benefit_exception_items.some((i) => i.status === 'exception')
        ? 'exception'
        : benefit_exception_items.some((i) => i.status === 'warning') ? 'warning' : 'on_track',
      items: benefit_exception_items,
    };
    const feasibility = {
      errors: feasibilityErrors({
        options, recommended_key: (row.recommended_key as string | null) ?? null,
        risks: (row.risks ?? []) as string[], rationale: String(row.rationale ?? ''),
        assumptions: (row.assumptions ?? []) as never, funding: (row.funding ?? null) as never,
        feasibility: (row.feasibility ?? []) as never, benefit_lines: benefitLines,
      }, { require_feasibility: settings.require_feasibility === true,
           require_funding: settings.require_funding === true }),
      benefit_measure_errors: benefitMeasureErrors(benefitLines),
    };
    const pir = pirState({
      go_live_date: (row.go_live_date as string | null) ?? null,
      today: new Date().toISOString().slice(0, 10),
      closed_at: (row.pir_closed_at as string | null) ?? null,
      lessons: (row.pir_lessons as string | null) ?? null,
      benefits_verdict: (row.pir_verdict as 'realised' | 'partially_realised' | 'not_realised' | null) ?? null,
      due_days: Number(settings.pir_due_days_after_go_live ?? 90),
    });
    const sustainability = sustainabilityEthicsVerdict(
      (row.sustainability_metrics ?? []) as SustainabilityMetric[],
      (row.ethics_review ?? null) as EthicsReview | null,
      { require_sustainability: settings.require_sustainability === true,
        require_ethics_review: settings.require_ethics_review === true,
        require_code_of_conduct: settings.require_code_of_conduct === true,
        require_declarations: settings.require_declarations === true,
        require_supplier_criteria: settings.require_supplier_criteria === true,
        require_esg_classification: settings.require_esg_classification === true,
        declaration_cadence_months: Number(settings.declaration_cadence_months ?? 12),
        declaration_overdue_grace_days: Number(settings.declaration_overdue_grace_days ?? 0),
        declaration_min_rate_pct: Number(settings.declaration_min_rate_pct ?? 100),
        supplier_min_coverage_pct: Number(settings.supplier_min_coverage_pct ?? 100),
        conflict_escalation_days: Number(settings.conflict_escalation_days ?? 5),
        code_of_conduct_version: String(settings.code_of_conduct_version ?? ''),
        ethics_notify_channels: Array.isArray(settings.ethics_notify_channels)
          ? settings.ethics_notify_channels as string[] : ['in_app'],
        require_esg_categories: Array.isArray(settings.require_esg_categories)
          ? settings.require_esg_categories as string[] : [],
        conflict_escalation_severities: Array.isArray(settings.conflict_escalation_severities)
          ? settings.conflict_escalation_severities as string[] : ['high', 'critical'],
        esg_review_cadence_months: Number(settings.esg_review_cadence_months ?? 3) });
    const initiationPkg = (row.initiation ?? null) as Initiation | null;
    const initiationErrs = initiationErrors(initiationPkg, {
      require_charter_mandate: settings.require_charter_mandate === true,
      require_assumptions: settings.require_assumptions === true });
    const recommended = options.find((o) => o.key === row.recommended_key) ?? null;
    const sensitivity = recommended
      ? sensitivityAnalysis(recommended, cfg, Number(settings.sensitivity_pct ?? 20)) : null;
    const tolerance = toleranceFinancialVerdict(initiationPkg, {
      cost: recommended?.cost ?? 0, benefit: recommended?.benefit ?? 0,
      base_cost: recommended?.cost ?? 0, base_benefit: recommended?.benefit ?? 0 });
    const gateReview = gateReviewVerdict({
      status: String(row.status ?? 'draft'), leakage_warning: leakage.warning,
      sustainability_approvable: sustainability.approvable,
      tolerance_verdict: tolerance.verdict, pir_status: pir.status });
    return { ...row, economics, leakage, benefit_dashboard, benefit_exception, feasibility, pir, sustainability,
      business_case_errors: businessCaseErrors(
        { options, recommended_key: (row.recommended_key as string | null) ?? null,
          risks: (row.risks ?? []) as string[], rationale: String(row.rationale ?? '') },
        { require_options: settings.require_options !== false,
          require_do_nothing_option: settings.require_do_nothing_option !== false }),
      exception_report_errors: row.exception_report
        ? exceptionReportErrors(row.exception_report as never) : null,
      option_economics: options.map((o) => ({ key: o.key, ...optionEconomics(o) })),
      exception_verdict: evaluateException([{
        dimension: 'benefit' as const,
        tolerance_pct: Number(settings.leakage_warn_pct ?? 20),
        forecast_variance_pct: leakage.leakage_pct ?? 0 }]),
      initiation_errors: initiationErrs,
      charter_mandate: charterMandateView(String(row.title_en ?? ''), initiationPkg,
        (row.recommended_key as string | null) ?? null),
      sensitivity, tolerance_financial: tolerance, gate_review: gateReview,
      benefit_review_cadence_months: Number(settings.benefit_review_cadence_months ?? 3),
      ai_draft_proposal: aiBusinessCaseDraftProposal({
        actor_permissions: [], idempotency_key: String(row.id ?? 'business-case'),
        hunks: options.map((o) => ({ field: o.key, before: null, after: o.key,
          source: null, confidence: 0 })) }),
      ai_draft_guard: { draft_only: true, can_approve: false, can_submit: false, can_send: false,
        can_activate: false, review_roles: ['senior_user', 'senior_supplier', 'pmo_controlling'],
        approve_roles: ['executive', 'lead_sponsor'] },
      consumption_contract: BUSINESS_CASE_CONSUMPTION_CONTRACT };
  }

  /** GET /settings/pmo-business-case */
  async settings(auth: AuthContext): Promise<Json & { version: number }> {
    await this.requireRead(auth);
    return this.one(Prisma.sql`SELECT pmo_business_case_settings_json() AS j`);
  }

  /** PUT /settings/pmo-business-case (System Admin, step-up, reason, If-Match, audited). */
  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json & { version: number }> {
    await this.access.requireAdmin('settings', 'edit');
    const { reason: why, ...body } = parse(settingsSchema, raw);
    const version = await this.stepUpVersion(auth, ifMatch);
    return this.one(Prisma.sql`SELECT admin_set_pmo_business_case_settings(${JSON.stringify(body)}::jsonb, ${why}::text, ${version}::int) AS j`);
  }

  /** GET /pmo-business-cases?status=&limit= */
  async list(auth: AuthContext, q: Record<string, unknown>): Promise<Json> {
    await this.requireRead(auth);
    const status = oneParam(q, 'status');
    const limit = oneParam(q, 'limit');
    const r = await this.one<Json>(Prisma.sql`SELECT pmo_business_cases_list(${status ?? null}::text, ${limit ? Number(limit) : 100}::int) AS j`);
    const settings = r.settings as Json;
    const items = ((r.items ?? []) as Json[]).map((i) => this.enrich({ ...i, settings }));
    const duplicates = findDuplicateCases(items as never[]);
    return { ...r, items, dashboard: pmoDashboardSummary(items as never[], duplicates) };
  }

  /** GET /pmo-business-cases/{id} */
  async get(auth: AuthContext, rawId: string): Promise<Json> {
    await this.requireRead(auth);
    const id = parse(uuidSchema, rawId);
    return this.enrich(await this.one<Json>(Prisma.sql`SELECT pmo_business_case_get(${id}::uuid) AS j`));
  }

  /** GET /pmo-business-cases/leakage-register — real register target vs realized per portfolio. */
  async leakageRegister(auth: AuthContext): Promise<Json> {
    await this.requireRead(auth);
    const r = await this.one<Json>(Prisma.sql`SELECT pmo_benefits_leakage_register() AS j`);
    const warn = Number(r.leakage_warn_pct ?? 20);
    const portfolios = ((r.portfolios ?? []) as Json[]).map((p) => {
      const planned = Number(p.total_planned ?? 0);
      const realised = Number(p.total_realised ?? 0);
      const leakage = Math.max(0, Math.round((planned - realised) * 100) / 100);
      const pct = planned > 0 ? Math.round((10000 * leakage) / planned) / 100 : null;
      return { ...p, leakage, leakage_pct: pct, warning: pct !== null && pct >= warn };
    });
    return { ...r, portfolios };
  }

  /** POST /pmo-business-cases (admin, step-up): create a draft. */
  async create(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const { reason: why, ...body } = parse(saveSchema, raw);
    await this.stepUp.require(auth);
    return this.enrich(await this.one<Json>(Prisma.sql`SELECT pmo_business_case_save(NULL::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text, NULL::int) AS j`));
  }

  /** PUT /pmo-business-cases/{id} (admin, step-up, If-Match): edit a draft/rejected case. */
  async update(auth: AuthContext, rawId: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const id = parse(uuidSchema, rawId);
    const { reason: why, ...body } = parse(saveSchema, raw);
    const version = await this.stepUpVersion(auth, ifMatch);
    return this.enrich(await this.one<Json>(Prisma.sql`SELECT pmo_business_case_save(${id}::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text, ${version}::int) AS j`));
  }

  /** POST /pmo-business-cases/{id}/decide (admin, step-up, If-Match):
   * submit, approve (never the creator; hurdle gate when settings require
   * it), reject, or close the PIR with lessons and a benefits verdict. */
  async decide(auth: AuthContext, rawId: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const id = parse(uuidSchema, rawId);
    const { reason: why, action, exception_report, ...body } = parse(decideSchema, raw);
    if (exception_report) {
      const reportErrors = exceptionReportErrors(exception_report);
      if (reportErrors.length) {
        throw problems.validation(reportErrors.map((code) => ({
          path: '/exception_report', code, message: `Exception report refused: ${code}.` })));
      }
    }
    const version = await this.stepUpVersion(auth, ifMatch);
    if (action === 'approve') {
      const cur = await this.get(auth, id);
      const sust = cur.sustainability as { errors: string[]; approvable: boolean };
      if (!sust.approvable) {
        throw problems.validation([{ path: '/sustainability_metrics', code: 'sustainability_ethics_gate',
          message: `Sustainability/ethics gate: ${sust.errors.join(', ')}.` }]);
      }
      const initiationErrs = (cur.initiation_errors ?? []) as string[];
      if (initiationErrs.length) {
        throw problems.validation([{ path: '/initiation', code: 'initiation_gate',
          message: `Initiation/Charter gate: ${initiationErrs.join(', ')}.` }]);
      }
      const settings = (cur.settings ?? {}) as Json;
      if (settings.require_economics_clear_hurdle === true) {
        const economics = cur.economics as { options: { key: string; clears_hurdle: boolean }[] };
        const rec = economics.options.find((o) => o.key === cur.recommended_key);
        if (!rec?.clears_hurdle) {
          throw problems.validation([{ path: '/recommended_key', code: 'hurdle_not_cleared',
            message: 'The recommended option does not clear the stored hurdle rate.' }]);
        }
      }
    }
    if (action === 'change_request') {
      const cur = await this.get(auth, id);
      const proposed = body.proposed ?? {
        recommended_key: (cur.recommended_key as string | null) ?? null,
        options: (cur.options ?? []) as BusinessCaseOption[],
        funding: (cur.funding ?? null) as never,
      };
      const assessment = assessBusinessCaseChange({
        baseline: (cur.approved_baseline ?? null) as never,
        current: { recommended_key: (cur.recommended_key as string | null) ?? null,
          options: (cur.options ?? []) as BusinessCaseOption[], funding: (cur.funding ?? null) as never },
        proposed: { recommended_key: proposed.recommended_key ?? null,
          options: proposed.options, funding: (proposed.funding ?? null) as never },
        change_request: { reference: body.reference ?? '', reason: why,
          requested_by: auth.user.id },
        materiality_pct: Number(((cur.settings ?? {}) as Json).change_materiality_pct ?? 10),
      });
      if (assessment.errors.length) {
        throw problems.validation(assessment.errors.map((code) => ({
          path: '/reference', code, message: `Change request refused: ${code}.` })));
      }
      const saved = await this.one<Json>(Prisma.sql`SELECT pmo_business_case_decide(${id}::uuid, ${action}::text, ${JSON.stringify({
        reference: body.reference, impact: assessment.impact, material: assessment.material,
        requires_gate_reaffirmation: assessment.requires_gate_reaffirmation })}::jsonb, ${why}::text, ${version}::int) AS j`);
      return { ...this.enrich(saved), change_assessment: assessment };
    }
    if (action === 'gate_reaffirm') {
      const errs = gateReaffirmationErrors({
        gate: body.gate ?? '', decided_by: auth.user.id,
        requested_by: '', decision: body.gate_decision ?? 'deferred',
        baseline_version: 1 });
      const real = errs.filter((e) => e !== 'baseline_version_required');
      if (real.length) {
        throw problems.validation(real.map((code) => ({
          path: '/gate', code, message: `Gate reaffirmation refused: ${code}.` })));
      }
      return this.enrich(await this.one<Json>(Prisma.sql`SELECT pmo_business_case_decide(${id}::uuid, ${action}::text, ${JSON.stringify({
        reference: body.reference, gate: body.gate, decision: body.gate_decision })}::jsonb, ${why}::text, ${version}::int) AS j`));
    }
    return this.enrich(await this.one<Json>(Prisma.sql`SELECT pmo_business_case_decide(${id}::uuid, ${action}::text, ${JSON.stringify(body)}::jsonb, ${why}::text, ${version}::int) AS j`));
  }

  /** GET /pmo-business-cases/benefit-dashboard — PMO expected/realised/deviation. */
  async benefitDashboard(auth: AuthContext): Promise<Json> {
    const r = await this.list(auth, {});
    const items = ((r.items ?? []) as Json[]).map((i) => ({
      id: i.id, project_id: i.project_id ?? null, portfolio_code: i.portfolio_code ?? null,
      status: i.status, benefit_dashboard: i.benefit_dashboard,
    }));
    return { items, consumption_contract: BUSINESS_CASE_CONSUMPTION_CONTRACT };
  }

  /** POST /pmo-business-cases/ai-drafts (admin, step-up): proposal only,
   * idempotent, diffed against the current values the caller names. */
  async createAiDraft(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const { reason: why, current_values: current, ...body } = parse(aiDraftSchema, raw);
    await this.stepUp.require(auth);
    const draft = body as unknown as AiDraft;
    const errors = aiDraftErrors(draft);
    if (errors.length) {
      throw problems.validation(errors.map((code) => ({
        path: '/sources', code, message: `AI draft refused: ${code}.` })));
    }
    const payload = { ...body, diff: aiDraftDiff(current ?? {}, body.values),
      previous_values: current ?? null, fingerprint: aiDraftFingerprint(draft) };
    return this.one<Json>(Prisma.sql`SELECT pmo_ai_draft_create(${JSON.stringify(payload)}::jsonb, ${why}::text) AS j`);
  }

  /** GET /pmo-business-cases/ai-drafts?status= */
  async listAiDrafts(auth: AuthContext, q: Record<string, unknown>): Promise<Json> {
    await this.requireRead(auth);
    const status = oneParam(q, 'status');
    return this.one<Json>(Prisma.sql`SELECT pmo_ai_drafts_list(${status ?? null}::text, ${100}::int) AS j`);
  }

  /** POST /pmo-business-cases/ai-drafts/{id}/decide (admin, step-up,
   * If-Match): review, approve (never the creator), reject, apply after
   * approval, or undo an applied draft. No sending or commitment here. */
  async decideAiDraft(auth: AuthContext, rawId: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const id = parse(uuidSchema, rawId);
    const { reason: why, action } = parse(aiDraftDecideSchema, raw);
    const version = await this.stepUpVersion(auth, ifMatch);
    const to: AiDraftStatus = action === 'submit_review' ? 'in_review'
      : action === 'approve' ? 'approved' : action === 'reject' ? 'rejected'
      : action === 'apply' ? 'applied' : 'undone';
    const list = await this.listAiDrafts(auth, {});
    const current = ((list.items ?? []) as Json[]).find((i) => i.id === id);
    if (current) {
      const errors = aiDraftTransitionErrors({
        from: current.status as AiDraftStatus, to,
        actor_id: auth.user.id,
        created_by: String(current.created_by ?? ''),
        can_review: true, can_approve: true });
      if (errors.length) {
        throw problems.validation(errors.map((code) => ({
          path: '/action', code, message: `AI draft transition refused: ${code}.` })));
      }
    }
    return this.one<Json>(Prisma.sql`SELECT pmo_ai_draft_decide(${id}::uuid, ${action}::text, ${why}::text, ${version}::int) AS j`);
  }
}
