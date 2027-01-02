import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { AccessService } from '../access/access.service';
import { StepUpService } from '../auth/step-up.service';
import { DbService } from '../db/db.service';
import { DoorService } from '../platform/db-door';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { evaluatePlan, rankCandidates, type ReallocationCandidate } from '../common/reallocation';
import {
  compareScenarios, contractorCapBreaches, successionThinSpots, workforceGaps,
  type WorkforceRow,
} from './workforce-planning.rules';
import {
  REPRIORITIZATION_SETTINGS, decideReprioritization, proposeReprioritization,
} from './reprioritization.rules';
import { effectiveQualificationSettings, eligibleAlternatives, expiryWarning, preAssignmentWarning, qualificationEligibility, type AlternativeCandidate, type CompetencyRow, type QualificationExemption, type QualificationLevel } from './qualification.rules';
import {
  INITIATION_RESOURCE_PERMISSIONS, INITIATION_RESOURCE_ROLE_MATRIX, assessInitiationResourcePlan,
  assessInitiationResourceRoleHolders, buildInitiationResourceAiDraft, competenceGapReport,
  assertInitiationResourceDraftApproved, effectiveInitiationResourceSettings,
  initiationResourceAuthority, transitionInitiationResourceAiDraft, validateInitiationResourceSettings,
  type InitiationResourcePlan,
} from './initiation-resource.rules';

const mirrorOk = (v: unknown): unknown => (v === undefined ? true : v);
const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const date = z.string().regex(dateRe);
const personId = uuidSchema.nullable().optional();
const personName = z.string().trim().min(1).max(120).nullable().optional();
const mode = z.enum(['hours', 'percentages']);
const requestSchema = z.object({
  mirror_preview: z.record(z.string(), z.unknown()).optional(),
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
const proposals = z.array(requestSchema).max(20);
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
const reprioritizationItem = z.object({
  id: z.string().trim().min(1).max(120),
  current_rank: z.number().int().min(1).max(100000),
  current_score: z.number().min(-1000).max(1000),
  funding_delta_pct: z.number().min(-100).max(100),
  risk_delta: z.number().min(-100).max(100),
  strategy_delta: z.number().min(-100).max(100),
}).strict();
const reprioritizationSettingsBody = z.object({
  enabled: z.boolean(),
  funding_weight: z.number().min(0).max(100),
  risk_weight: z.number().min(0).max(100),
  strategy_weight: z.number().min(0).max(100),
  min_change_score: z.number().min(0).max(100),
  max_rank_move: z.number().int().min(1).max(50),
  reason: z.string().trim().min(3).max(1000),
}).strict().refine((b) => b.funding_weight + b.risk_weight + b.strategy_weight > 0, {
  message: 'At least one signal weight is above zero.',
});
const reprioritizationPreviewSchema = z.object({
  items: z.array(reprioritizationItem).min(1).max(500),
}).strict();
const reprioritizationDecisionSchema = reprioritizationPreviewSchema.extend({
  proposer_id: z.string().trim().min(1).max(120),
  reason: z.string().trim().min(3).max(1000),
  approved_ids: z.array(z.string().trim().min(1).max(120)).max(500),
}).strict();
const simulateSchema = z.object({
  region_id: z.number().int().min(1).max(999999).nullable().optional(),
  proposals,
}).strict();
const candidate = z.object({
  site_id: uuidSchema,
  person_id: uuidSchema.nullable().optional(),
  person_name: z.string().trim().min(1).max(120).nullable().optional(),
  skill_code: z.string().regex(/^[a-z0-9_]{2,30}$/),
  mode,
  hours: z.number().gt(0).max(10000).nullable().optional(),
  pct: z.number().int().min(1).max(100).nullable().optional(),
  start_date: date,
  end_date: date,
  go_live_date: date,
  note: z.string().max(1000).nullable().optional(),
}).strict().refine((p) => (p.mode === 'hours' ? p.hours !== undefined && p.hours !== null : p.pct !== undefined && p.pct !== null), {
  message: 'hours mode needs hours, percentages mode needs pct.',
});
const previewSchema = z.object({
  region_id: z.number().int().min(1).max(999999).nullable().optional(),
  candidates: z.array(candidate).min(1).max(20),
}).strict();
const saveSchema = z.object({
  name: z.string(),
  note: z.string().nullable().optional(),
  region_id: z.number().int().min(1).max(999999).nullable().optional(),
  proposals,
  version: z.number().int().min(1).optional(),
}).strict();

const workforceSettingsBody = z.object({
  enabled: z.boolean(),
  horizon_periods: z.number().int().min(1).max(36),
  target_utilisation_pct: z.number().int().min(1).max(100),
  overload_pct: z.number().int().min(50).max(300),
  contractor_share_cap_pct: z.number().int().min(0).max(100),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const workforcePlanBody = z.object({
  skill: z.string().trim().min(1).max(80),
  period: z.string().regex(/^\d{4}-\d{2}$/),
  scenario: z.string().trim().min(1).max(60).default('base'),
  demand_fte: z.number().min(0).max(100000),
  supply_fte: z.number().min(0).max(100000),
  contractor_fte: z.number().min(0).max(100000),
  succession_ready_fte: z.number().min(0).max(100000),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const workforceDeleteBody = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

interface PmoWorkforceSettingsDto {
  enabled: boolean;
  horizon_periods: number;
  target_utilisation_pct: number;
  overload_pct: number;
  contractor_share_cap_pct: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
  rows: (WorkforceRow & { id: string; scenario: string })[];
}

export interface PmoReprioritizationStateDto {
  enabled: boolean;
  funding_weight: number;
  risk_weight: number;
  strategy_weight: number;
  min_change_score: number;
  max_rank_move: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
  decisions: unknown[];
}

const settingsBody = z.object({
  default_mode: z.enum(['hours', 'percentages']),
  default_weekly_hours: z.number().int().min(1).max(168),
  over_allocation_pct: z.number().int().min(50).max(200),
  request_ttl_days: z.number().int().min(1).max(30),
  simulation_weeks: z.number().int().min(1).max(26),
  notify_decisions: z.boolean(),
  reallocation_enabled: z.boolean(),
  reallocation_go_live_weight: z.number().int().min(0).max(100),
  reallocation_capacity_weight: z.number().int().min(0).max(100),
  reallocation_min_score: z.number().int().min(0).max(100),
  reallocation_horizon_weeks: z.number().int().min(1).max(26),
  qualification_guard_enabled: z.boolean().optional(),
  qualification_warn_only: z.boolean().optional(),
  critical_skill_codes: z.array(z.string().regex(/^[a-z0-9_]{2,30}$/)).max(100).optional(),
  qualification_warn_days: z.number().int().min(0).max(365).optional(),
  qualification_min_levels: z.record(z.string().regex(/^[a-z0-9_]{2,30}$/),
    z.enum(['Awareness', 'Practitioner', 'Advanced', 'Trainer'])).optional(),
  qualification_proof_required_skills: z.array(z.string().regex(/^[a-z0-9_]{2,30}$/)).max(100).optional(),
  qualification_mode: z.enum(['off', 'warn', 'block']).optional(),
  critical_skill_requirements: z.array(z.object({
    skill_code: z.string().regex(/^[a-z0-9_]{2,30}$/),
    min_level: z.enum(['Awareness', 'Practitioner', 'Advanced', 'Trainer']).nullable().optional(),
    mandatory_certificate: z.boolean().optional(),
    certificate_code: z.string().regex(/^[a-z0-9_]{2,60}$/).nullable().optional(),
    require_evidence: z.boolean().optional(),
    require_expiry: z.boolean().optional(),
  }).strict()).max(100).optional(),
  qualification_certificate_codes: z.record(z.string().regex(/^[a-z0-9_]{2,30}$/),
    z.string().regex(/^[a-z0-9_]{2,60}$/)).optional(),
  qualification_waiver_enabled: z.boolean().optional(),
  qualification_waiver_max_days: z.number().int().min(1).max(730).optional(),
  qualification_notify_enabled: z.boolean().optional(),
  initiation_ai_draft_enabled: z.boolean().optional(),
  initiation: z.object({
    enabled: z.boolean(), plan_required: z.boolean(),
    require_critical_role_holder: z.boolean(), require_competence_evidence: z.boolean(),
    competence_review_cadence_days: z.number().int().min(1).max(730),
    ai_draft_enabled: z.boolean(), notify_on_blocked: z.boolean(),
  }).strict().optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict().refine((b) => b.reallocation_go_live_weight + b.reallocation_capacity_weight > 0, {
  message: 'At least one ranking weight is above zero.',
});

export interface PmoAllocationSettingsDto {
  pmo_type: string | null; // read-only from #3865 settings key; never written here
  default_mode: 'hours' | 'percentages';
  default_weekly_hours: number;
  over_allocation_pct: number;
  request_ttl_days: number;
  simulation_weeks: number;
  notify_decisions: boolean;
  reallocation_enabled: boolean;
  reallocation_go_live_weight: number;
  reallocation_capacity_weight: number;
  reallocation_min_score: number;
  reallocation_horizon_weeks: number;
  qualification_guard_enabled: boolean;
  qualification_warn_only: boolean;
  critical_skill_codes: string[];
  qualification_warn_days: number;
  qualification_min_levels: Record<string, QualificationLevel>;
  qualification_proof_required_skills: string[];
  qualification_mode: 'off' | 'warn' | 'block';
  critical_skill_requirements: { skill_code: string; min_level: QualificationLevel | null;
    mandatory_certificate: boolean; certificate_code: string | null;
    require_evidence: boolean; require_expiry: boolean }[];
  qualification_certificate_codes: Record<string, string>;
  qualification_waiver_enabled: boolean;
  qualification_waiver_max_days: number;
  qualification_notify_enabled: boolean;
  initiation_ai_draft_enabled?: boolean;
  initiation?: Record<string, unknown>;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

const metricJson = (m: ReturnType<typeof evaluatePlan>) => ({
  candidates: m.candidates, booking_conflicts: m.bookingConflicts, excess_hours: m.excessHours,
  scheduled_conflicts: m.scheduledConflicts, displaced: m.displaced, replan_minutes: m.replanMinutes,
  go_live_hits: m.goLiveHits, go_live_hit_pct: m.goLiveHitPct,
});

/**
 * PMO-04 (migration 9669): dated resource allocation by hours or percentages, with skills matching, a request-and-commit workflow,
 * conflict resolution and a simulation that never writes. Every rule (the regions, the grant, the capacity, the conflict) lives in the
 * database functions; this layer only shapes the call. A simulation is never applied before approval.
 */
@Injectable()
export class PmoAllocationService extends DoorService {
  constructor(db: DbService, private readonly limiter: RateLimiter, private readonly access: AccessService, private readonly stepUp: StepUpService) {
    super(db);
  }

  getSettings(): Promise<PmoAllocationSettingsDto> {
    return this.callJ(Prisma.sql`SELECT pmo_allocation_state() AS j`) as Promise<PmoAllocationSettingsDto>;
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<PmoAllocationSettingsDto> {
    const { reason, ...parsed } = parse(settingsBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    // Qualification keys are optional on the wire: an older settings form
    // keeps the stored guard instead of silently switching it off.
    const cur = await this.getSettings();
    // A sent requirements list is authoritative: the maps derive from it,
    // so clearing a requirement on the screen is not resurrected from the
    // stored maps (and vice versa the maps alone still work for older forms).
    const reqSent = parsed.critical_skill_requirements !== undefined;
    const qual = effectiveQualificationSettings({
      qualification_guard_enabled: parsed.qualification_guard_enabled ?? cur.qualification_guard_enabled ?? false,
      qualification_warn_only: parsed.qualification_warn_only ?? cur.qualification_warn_only ?? false,
      qualification_mode: parsed.qualification_mode ?? cur.qualification_mode,
      critical_skill_codes: parsed.critical_skill_codes ?? cur.critical_skill_codes ?? [],
      qualification_warn_days: parsed.qualification_warn_days ?? cur.qualification_warn_days ?? 30,
      qualification_min_levels: reqSent ? {} : parsed.qualification_min_levels ?? cur.qualification_min_levels ?? {},
      qualification_proof_required_skills: reqSent ? [] : parsed.qualification_proof_required_skills ?? cur.qualification_proof_required_skills ?? [],
      critical_skill_requirements: (parsed.critical_skill_requirements ?? cur.critical_skill_requirements ?? [])
        .map((r) => ({ skill_code: r.skill_code, min_level: r.min_level ?? null,
          mandatory_certificate: r.mandatory_certificate ?? false, certificate_code: r.certificate_code ?? null,
          require_evidence: r.require_evidence ?? false, require_expiry: r.require_expiry ?? false })),
      qualification_certificate_codes: reqSent ? {} : parsed.qualification_certificate_codes ?? cur.qualification_certificate_codes ?? {},
      qualification_waiver_enabled: parsed.qualification_waiver_enabled ?? cur.qualification_waiver_enabled ?? true,
      qualification_waiver_max_days: parsed.qualification_waiver_max_days ?? cur.qualification_waiver_max_days ?? 366,
      qualification_notify_enabled: parsed.qualification_notify_enabled ?? cur.qualification_notify_enabled ?? false,
    });
    const initiation = effectiveInitiationResourceSettings(
      parsed.initiation ?? cur.initiation ?? {});
    const body = { ...parsed, ...qual, initiation,
      initiation_ai_draft_enabled: parsed.initiation_ai_draft_enabled
        ?? initiation.ai_draft_enabled ?? cur.initiation_ai_draft_enabled ?? false };
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.callJ(Prisma.sql`SELECT admin_set_pmo_allocation(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS j`) as Promise<PmoAllocationSettingsDto>;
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
    return this.callJ(Prisma.sql`SELECT pmo_alloc_list(${region}::integer, ${status}::text, ${person}::uuid, ${site}::uuid, ${from}::date, ${to}::date) AS j`);
  }

  async exportCsv(q: Record<string, unknown>): Promise<string> {
    const region = q.region_id === undefined ? null : Number(q.region_id);
    if (region !== null && (!Number.isInteger(region) || region < 1)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'A region id.' }]);
    const status = typeof q.status === 'string' ? q.status : null;
    return this.callJ(Prisma.sql`SELECT pmo_alloc_export(${region}::integer, ${status}::text) AS j`) as Promise<string>;
  }

  async get(id: string): Promise<unknown> {
    return this.callJ(Prisma.sql`SELECT pmo_alloc_get(${this.id(id)}::uuid) AS j`);
  }

  async request(auth: AuthContext, body: unknown): Promise<unknown> {
    const b = parse(requestSchema, body ?? {});
    const out = await this.callJ(Prisma.sql`SELECT pmo_alloc_request(${b.site_id}::uuid, ${b.person_id ?? null}::uuid, ${b.person_name ?? null}::text,
      ${b.skill_code}::text, ${b.mode}::text, ${b.hours ?? null}::numeric, ${b.pct ?? null}::integer,
      ${b.start_date}::date, ${b.end_date}::date, ${b.note ?? null}::text) AS j`);
    const mp = b.mirror_preview ?? {};
    return { ...(out as Record<string, unknown>),
      mirror_preview: b.mirror_preview ? {
        transitionInitiationResourceAiDraft: 'transitionInitiationResourceAiDraft' in mp ? mirrorOk(transitionInitiationResourceAiDraft(...(mp.transitionInitiationResourceAiDraft as Parameters<typeof transitionInitiationResourceAiDraft>))) : null,
        assertInitiationResourceDraftApproved: 'assertInitiationResourceDraftApproved' in mp ? mirrorOk(assertInitiationResourceDraftApproved(...(mp.assertInitiationResourceDraftApproved as Parameters<typeof assertInitiationResourceDraftApproved>))) : null,
      } : null };
  }

  async commit(auth: AuthContext, id: string, body: unknown): Promise<unknown> {
    const b = parse(decisionSchema, body ?? {});
    return this.callJ(Prisma.sql`SELECT pmo_alloc_commit(${this.id(id)}::uuid, ${b.version}::integer, ${b.reason}::text) AS j`);
  }

  async release(auth: AuthContext, id: string, body: unknown): Promise<unknown> {
    const b = parse(decisionSchema, body ?? {});
    return this.callJ(Prisma.sql`SELECT pmo_alloc_release(${this.id(id)}::uuid, ${b.version}::integer, ${b.reason}::text) AS j`);
  }

  async cancel(auth: AuthContext, id: string, body: unknown): Promise<unknown> {
    const b = parse(decisionSchema, body ?? {});
    return this.callJ(Prisma.sql`SELECT pmo_alloc_cancel(${this.id(id)}::uuid, ${b.version}::integer, ${b.reason}::text) AS j`);
  }

  async resolve(auth: AuthContext, id: string, body: unknown): Promise<unknown> {
    const b = parse(resolveSchema, body ?? {});
    return this.callJ(Prisma.sql`SELECT pmo_alloc_resolve(${this.id(id)}::uuid, ${b.version}::integer, ${b.action}::text,
      ${b.start_date ?? null}::date, ${b.end_date ?? null}::date, ${b.hours ?? null}::numeric, ${b.pct ?? null}::integer,
      ${b.person_id ?? null}::uuid, ${b.person_name ?? null}::text, ${b.reason}::text) AS j`);
  }

  async conflicts(q: Record<string, unknown>): Promise<unknown> {
    const region = q.region_id === undefined ? null : Number(q.region_id);
    if (region !== null && (!Number.isInteger(region) || region < 1)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'A region id.' }]);
    const from = typeof q.from === 'string' && dateRe.test(q.from) ? q.from : null;
    const to = typeof q.to === 'string' && dateRe.test(q.to) ? q.to : null;
    return this.callJ(Prisma.sql`SELECT pmo_alloc_conflicts(${region}::integer, ${from}::date, ${to}::date) AS j`);
  }

  async skills(personId: string, skill: string, endDate?: string, startDate?: string): Promise<unknown> {
    if (!/^[a-z0-9_]{2,30}$/.test(skill)) throw problems.notFound();
    if (endDate !== undefined && !dateRe.test(endDate)) {
      throw problems.validation([{ path: '/end_date', code: 'invalid', message: 'A date the qualification must stay valid through.' }]);
    }
    const r = await this.callJ(Prisma.sql`SELECT pmo_alloc_skills(${this.id(personId)}::uuid, ${skill}::text) AS j`) as Record<string, unknown>;
    const cfg = await this.getSettings();
    const today = new Date().toISOString().slice(0, 10);
    const end = endDate ?? today;
    const start = startDate && dateRe.test(startDate) ? startDate : today;
    const exemptions = await this.callJ(Prisma.sql`SELECT pmo_qual_exemptions_list() AS j`) as { items?: QualificationExemption[] };
    const exemption = (exemptions.items ?? []).find((e) => e.person_id === personId
      && e.skill_code.toLowerCase() === skill.toLowerCase()) ?? null;
    const eligibility = qualificationEligibility({
      skill_code: skill,
      competencies: (r.competencies ?? []) as CompetencyRow[],
      start_date: start, end_date: end,
      settings: effectiveQualificationSettings(cfg),
      exemption,
    });
    return { ...r, eligibility, expiry_warning: expiryWarning(eligibility),
      pre_assignment_warning: preAssignmentWarning(eligibility),
      renewal_due: eligibility.valid_until,
      alternatives: eligibleAlternatives({
        candidates: (r.alternatives ?? []) as AlternativeCandidate[],
        exclude_person_id: personId, end_date: end,
        min_level: eligibility.min_level, proof_required: eligibility.proof_required,
        certificate_code: eligibility.requirement?.certificate_code ?? null,
        require_evidence: eligibility.requirement?.require_evidence ?? false,
        require_expiry: eligibility.requirement?.require_expiry ?? false,
      }), waivers: (exemptions.items ?? []).filter((e) => e.person_id === personId
        && e.skill_code.toLowerCase() === skill.toLowerCase() && !e.revoked_at),
      exemptions: (exemptions.items ?? []).filter((e) => e.person_id === personId
        && e.skill_code.toLowerCase() === skill.toLowerCase() && !e.revoked_at) };
  }

  /** PMI-07 gap report from the live Competencies register, with the
   * competence-gap summary/triggers and eligible alternatives per gap. */
  async qualificationGaps(endDate?: string): Promise<unknown> {
    if (endDate !== undefined && !dateRe.test(endDate)) {
      throw problems.validation([{ path: '/end_date', code: 'invalid', message: 'A date the qualification must stay valid through.' }]);
    }
    const r = await this.callJ(Prisma.sql`SELECT pmo_alloc_qualification_gaps(${endDate ?? null}::date) AS j`) as
      { rows?: { person_id: string | null; person_name: string | null; skill_code: string; status: string; valid_until: string | null; critical: boolean; level: string | null; certificate_no: string | null; proof_ref: string | null }[] };
    const rows = r.rows ?? [];
    const cfg = await this.getSettings();
    const gaps = competenceGapReport(rows);
    const eligibleBySkill = new Map<string, typeof rows>();
    for (const row of rows.filter((x) => x.status === 'eligible' || x.status === 'expiring_soon')) {
      eligibleBySkill.set(row.skill_code, [...(eligibleBySkill.get(row.skill_code) ?? []), row]);
    }
    return { ...r, summary: gaps, report: gaps, mode: cfg.qualification_mode ?? 'off',
      requirements: cfg.critical_skill_requirements ?? [], warn_only: cfg.qualification_warn_only ?? false,
      gaps: gaps.gaps.map((g) => ({ ...g, renewal_due: g.valid_until,
        alternatives: eligibleAlternatives({
          candidates: (eligibleBySkill.get(g.skill_code) ?? []).map((x) => ({
            person_id: x.person_id, person_name: x.person_name, level: x.level,
            valid_until: x.valid_until, certificate_no: x.certificate_no, proof_ref: x.proof_ref,
            certificate_code: (x as { certificate_code?: string | null }).certificate_code ?? x.certificate_no,
            evidence_ref: (x as { evidence_ref?: string | null }).evidence_ref ?? x.proof_ref ?? x.certificate_no })),
          exclude_person_id: g.person_id, end_date: endDate ?? new Date().toISOString().slice(0, 10),
          min_level: (cfg.qualification_min_levels ?? {})[g.skill_code] ?? null,
          proof_required: (cfg.qualification_proof_required_skills ?? []).includes(g.skill_code),
          certificate_code: (cfg.qualification_certificate_codes ?? {})[g.skill_code] ?? null,
          require_evidence: (cfg.critical_skill_requirements ?? [])
            .some((r) => r.skill_code === g.skill_code && (r.require_evidence || r.mandatory_certificate)),
          require_expiry: (cfg.qualification_proof_required_skills ?? []).includes(g.skill_code)
            || (cfg.critical_skill_requirements ?? [])
              .some((r) => r.skill_code === g.skill_code && (r.require_expiry || r.mandatory_certificate)),
        }) })) };
  }

  async grantExemption(auth: AuthContext, body: unknown): Promise<unknown> {
    const b = parse(z.object({
      person_id: uuidSchema, skill_code: z.string().regex(/^[a-z0-9_]{2,30}$/),
      authority: z.enum(['executive_sponsor', 'steering_board']),
      reason: z.string().trim().min(3).max(1000),
      valid_from: date, valid_until: date,
    }).strict(), body ?? {});
    await this.stepUp.require(auth);
    return this.callJ(Prisma.sql`SELECT pmo_qual_exemption_grant(${b.person_id}::uuid, ${b.skill_code}::text,
      ${b.authority}::text, ${b.reason}::text, ${b.valid_from}::date, ${b.valid_until}::date) AS j`);
  }

  async revokeExemption(auth: AuthContext, id: string, body: unknown): Promise<unknown> {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), body ?? {});
    await this.stepUp.require(auth);
    return this.callJ(Prisma.sql`SELECT pmo_qual_exemption_revoke(${this.id(id)}::uuid, ${b.reason}::text) AS j`);
  }

  async listExemptions(): Promise<unknown> {
    return this.callJ(Prisma.sql`SELECT pmo_qual_exemptions_list() AS j`);
  }
  // Waiver is the same approved exemption under its other name; one door.
  listWaivers(): Promise<unknown> { return this.listExemptions(); }
  grantWaiver(auth: AuthContext, body: unknown): Promise<unknown> {
    const b = (body ?? {}) as Record<string, unknown>;
    return this.grantExemption(auth, { authority: 'steering_board', ...b });
  }
  revokeWaiver(auth: AuthContext, id: string, body: unknown): Promise<unknown> {
    return this.revokeExemption(auth, id, body);
  }

  /** Stored reprioritization settings and the decision register (migration 11621). */
  async reprioritizationState(): Promise<PmoReprioritizationStateDto> {
    return this.callJ(Prisma.sql`SELECT pmo_reprioritization_state() AS j`) as Promise<PmoReprioritizationStateDto>;
  }

  async setReprioritizationSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<PmoReprioritizationStateDto> {
    const { reason, ...body } = parse(reprioritizationSettingsBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.callJ(Prisma.sql`SELECT admin_set_pmo_reprioritization(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS j`) as Promise<PmoReprioritizationStateDto>;
  }

  /**
   * Dynamic reprioritization preview (P1 point 23): funding/risk/strategy
   * changes propose a new priority order with drivers named, under the
   * STORED settings only (a caller cannot enable it from the request body).
   * Preview only, applied:false; no silent reprioritization ever happens.
   */
  async reprioritizationPreview(auth: AuthContext, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(reprioritizationPreviewSchema, body ?? {});
    const state = await this.reprioritizationState();
    const settings = { ...REPRIORITIZATION_SETTINGS, ...state };
    return {
      enabled: settings.enabled,
      applied: false,
      decision: 'authorized_human',
      settings: {
        enabled: settings.enabled, funding_weight: Number(settings.funding_weight),
        risk_weight: Number(settings.risk_weight), strategy_weight: Number(settings.strategy_weight),
        min_change_score: Number(settings.min_change_score), max_rank_move: Number(settings.max_rank_move),
      },
      proposals: proposeReprioritization(b.items, {
        ...settings,
        funding_weight: Number(settings.funding_weight), risk_weight: Number(settings.risk_weight),
        strategy_weight: Number(settings.strategy_weight), min_change_score: Number(settings.min_change_score),
        max_rank_move: Number(settings.max_rank_move),
      }),
    };
  }

  /**
   * Human approval gate: the approver is the authenticated caller and must
   * differ from the proposer, with a reason. The decision is recorded in
   * the register (audited); approval applies nothing — the approved order
   * is applied through the existing commit/resolve doors.
   */
  async reprioritizationDecision(auth: AuthContext, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(reprioritizationDecisionSchema, body ?? {});
    const state = await this.reprioritizationState();
    const settings = {
      ...REPRIORITIZATION_SETTINGS, enabled: state.enabled,
      funding_weight: Number(state.funding_weight), risk_weight: Number(state.risk_weight),
      strategy_weight: Number(state.strategy_weight), min_change_score: Number(state.min_change_score),
      max_rank_move: Number(state.max_rank_move),
    };
    const proposals = proposeReprioritization(b.items, settings);
    let decision;
    try {
      decision = decideReprioritization(proposals, {
        proposer_id: b.proposer_id,
        approver_id: auth.user.id,
        reason: b.reason,
        approved_ids: b.approved_ids,
      });
    } catch (e) {
      throw problems.validation([{ path: '/approved_ids', code: e instanceof Error ? e.message : 'reprioritization_decision_refused', message: 'Reprioritization decision refused.' }]);
    }
    const recorded = (await this.callJ(Prisma.sql`SELECT pmo_reprioritization_decision_record(${JSON.stringify({
      proposer_id: b.proposer_id, status: decision.status,
      approved_ids: decision.approved_ids, rejected_ids: decision.rejected_ids, proposals,
    })}::jsonb, ${b.reason}::text) AS j`)) as PmoReprioritizationStateDto & { decision_id?: string };
    return { ...decision, proposals, decision_id: recorded.decision_id ?? null, decisions: recorded.decisions };
  }

  async simulate(auth: AuthContext, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(simulateSchema, body ?? {});
    return this.callJ(Prisma.sql`SELECT pmo_alloc_simulate(${JSON.stringify(b.proposals)}::jsonb, ${b.region_id ?? null}::integer) AS j`);
  }

  /**
   * Capacity reallocation preview: ranks candidate site allocations by go-live
   * urgency and the actual team capacity from the existing simulation door.
   * Recommendation only (applied: false); the authorized human decides through
   * the existing commit/resolve doors. Off by default via settings.
   */
  async reallocationPreview(auth: AuthContext, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(previewSchema, body ?? {});
    const settings = await this.getSettings();
    const proposals = b.candidates.map((c) => { const { go_live_date, ...p } = c; void go_live_date; return p; });
    const sim = (await this.callJ(
      Prisma.sql`SELECT pmo_alloc_simulate(${JSON.stringify(proposals)}::jsonb, ${b.region_id ?? null}::integer) AS j`,
    )) as { as_of: string; totals: unknown; rows: { person_id: string | null; person_name: string | null; week: string; capacity_hours: number; load_pct: number; status: string }[] };
    if (!settings.reallocation_enabled) {
      return { enabled: false, applied: false, decision: 'authorized_human', as_of: sim.as_of, simulation_totals: sim.totals, recommendations: [], metrics: null };
    }
    const monday = (d: string) => {
      const dt = new Date(`${d}T00:00:00Z`);
      dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
      return dt.getTime();
    };
    const weekMs = 7 * 24 * 3600 * 1000;
    const origin = Math.min(...b.candidates.map((c) => monday(c.start_date)));
    const weights = {
      goLive: settings.reallocation_go_live_weight,
      capacity: settings.reallocation_capacity_weight,
      minScore: settings.reallocation_min_score,
      horizonWeeks: settings.reallocation_horizon_weeks,
    };
    const abstract: ReallocationCandidate[] = b.candidates.map((c, i) => {
      const rows = sim.rows.filter(
        (r) => (c.person_id ? r.person_id === c.person_id : r.person_name === c.person_name)
          && monday(r.week) >= monday(c.start_date) && monday(r.week) <= monday(c.end_date),
      );
      const capacity = rows[0]?.capacity_hours ?? settings.default_weekly_hours;
      const durationWeeks = Math.max(1, Math.round((monday(c.end_date) - monday(c.start_date)) / weekMs) + 1);
      return {
        id: `${c.site_id}#${i}`,
        team: c.person_id ?? c.person_name ?? '',
        weeklyHours: c.mode === 'percentages' ? Math.round(((c.pct ?? 0) * capacity) / 100 * 100) / 100 : Math.round(((c.hours ?? 0) / durationWeeks) * 100) / 100,
        capacityHours: capacity,
        startWeek: Math.round((monday(c.start_date) - origin) / weekMs),
        durationWeeks,
        goLiveWeek: Math.round((monday(c.go_live_date) - origin) / weekMs),
        maxLoadPct: rows.length ? Math.max(...rows.map((r) => r.load_pct)) : 0,
        overWeeks: rows.filter((r) => r.status === 'over').length,
      };
    });
    const ranked = rankCandidates(abstract, weights);
    const byId = new Map(b.candidates.map((c, i) => [`${c.site_id}#${i}`, c]));
    return {
      enabled: true,
      applied: false,
      decision: 'authorized_human',
      as_of: sim.as_of,
      horizon_weeks: weights.horizonWeeks,
      simulation_totals: sim.totals,
      recommendations: ranked.map((r) => {
        const c = byId.get(r.id)!;
        const slackDays = Math.round((Date.parse(c.go_live_date) - Date.parse(c.end_date)) / 86400000);
        return {
          rank: r.rank, site_id: c.site_id, person_id: c.person_id ?? null, person_name: c.person_name ?? null,
          skill_code: c.skill_code, start_date: c.start_date, end_date: c.end_date, go_live_date: c.go_live_date,
          slack_days: slackDays, within_horizon: slackDays <= weights.horizonWeeks * 7,
          score: r.score, go_live_score: r.goLiveScore, capacity_score: r.capacityScore,
          max_load_pct: r.maxLoadPct, over_weeks: r.overWeeks, recommendation: r.recommendation,
        };
      }),
      metrics: {
        baseline: metricJson(evaluatePlan(abstract)),
        recommended: metricJson(evaluatePlan(ranked, { manual: false })),
      },
    };
  }

  /**
   * Workforce planning (migration 11621): the settings and plan register come
   * from the definer door; gaps, hiring need, succession coverage, contractor
   * cap breaches and the scenario comparison are computed here by the one
   * rules module, so the screen never re-derives them.
   */
  async workforceState(): Promise<unknown> {
    const raw = (await this.callJ(Prisma.sql`SELECT pmo_workforce_state() AS j`)) as PmoWorkforceSettingsDto;
    const cfg = {
      target_utilisation_pct: raw.target_utilisation_pct,
      overload_pct: raw.overload_pct,
      contractor_share_cap_pct: raw.contractor_share_cap_pct,
    };
    const rows = (raw.rows ?? []).map((r) => ({
      ...r,
      demand_fte: Number(r.demand_fte), supply_fte: Number(r.supply_fte),
      contractor_fte: Number(r.contractor_fte), succession_ready_fte: Number(r.succession_ready_fte ?? 0),
    }));
    const gaps = workforceGaps(rows, cfg).map((g, i) => ({ ...g, id: rows[i]!.id, scenario: rows[i]!.scenario }));
    const byScenario = new Map<string, WorkforceRow[]>();
    for (const r of rows) byScenario.set(r.scenario, [...(byScenario.get(r.scenario) ?? []), r]);
    return {
      ...raw,
      rows: gaps,
      contractor_cap_breaches: contractorCapBreaches(gaps, raw.contractor_share_cap_pct),
      succession_thin_spots: successionThinSpots(gaps),
      scenarios: compareScenarios([...byScenario.entries()].map(([name, rs]) => ({ name, rows: rs }))),
    };
  }

  async setWorkforceSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<unknown> {
    const { reason, ...body } = parse(workforceSettingsBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    await this.callJ(Prisma.sql`SELECT admin_set_pmo_workforce(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS j`);
    return this.workforceState();
  }

  async upsertWorkforcePlan(auth: AuthContext, raw: unknown): Promise<unknown> {
    const { reason, ...body } = parse(workforcePlanBody, raw ?? {});
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    await this.callJ(Prisma.sql`SELECT pmo_workforce_plan_upsert(${JSON.stringify(body)}::jsonb, ${reason}::text) AS j`);
    return this.workforceState();
  }

  async deleteWorkforcePlan(auth: AuthContext, id: string, raw: unknown): Promise<unknown> {
    const { reason } = parse(workforceDeleteBody, raw ?? {});
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    await this.callJ(Prisma.sql`SELECT pmo_workforce_plan_delete(${this.id(id)}::uuid, ${reason}::text) AS j`);
    return this.workforceState();
  }

  async listSimulations(): Promise<unknown> {
    return this.callJ(Prisma.sql`SELECT pmo_alloc_simulations_json() AS j`);
  }

  async getSimulation(id: string): Promise<unknown> {
    return this.callJ(Prisma.sql`SELECT pmo_alloc_simulation_get(${this.id(id)}::uuid) AS j`);
  }

  async saveSimulation(auth: AuthContext, id: string | null, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const sid = id === null ? null : this.id(id);
    const b = parse(saveSchema, body ?? {});
    if (sid !== null && b.version === undefined) throw problems.validation([{ path: '/version', code: 'required', message: 'Send the version you read.' }]);
    return this.callJ(Prisma.sql`SELECT pmo_alloc_simulation_save(${sid}::uuid, ${b.name}::text, ${b.note ?? null}::text, ${b.region_id ?? null}::integer,
      ${JSON.stringify(b.proposals)}::jsonb, ${b.version ?? null}::integer) AS j`);
  }

  async hideSimulation(id: string): Promise<void> {
    const sid = this.id(id);
    await this.callJ(Prisma.sql`SELECT pmo_alloc_simulation_hide(${sid}::uuid)::text AS j`);
  }

  /** INIT-05/PMI-07: initiation Resource/Competence assessment, role
   * holders and competence gap report. Preview only, under the
   * caller's own sites view scope; assignment stays with the
   * allocation request/commit doors and their qualification guard. */
  async initiationAssessment(auth: AuthContext, body: Record<string, unknown>): Promise<unknown> {
    const regions = await this.access.regions('sites', 'view');
    if (regions && regions.length === 0) throw problems.forbidden('action_forbidden', 'You need view on sites for the initiation assessment.');
    void auth;
    try {
      const cfg = await this.getSettings();
      const plan = structuredClone(body.plan ?? {}) as InitiationResourcePlan;
      // Live register fill: a named critical holder with no caller rows
      // is judged from the Competencies register, never from silence.
      for (const role of plan.roles ?? []) {
        if (role.critical && role.holder_id && role.skill_code
            && uuidSchema.safeParse(role.holder_id).success
            && !(role.holder_competencies?.length)) {
          const door = await this.callJ(Prisma.sql`SELECT pmo_alloc_skills(${role.holder_id}::uuid, ${role.skill_code}::text) AS j`) as { competencies?: CompetencyRow[] };
          role.holder_competencies = door.competencies ?? [];
        }
      }
      if (body.settings !== undefined) {
        const badSettings = validateInitiationResourceSettings(body.settings);
        if (badSettings.length) {
          throw new Error(`Unknown or mistyped initiation settings: ${badSettings.join(', ')}`);
        }
      }
      const storedInitiation = effectiveInitiationResourceSettings(cfg.initiation ?? {});
      const verdict = assessInitiationResourcePlan(plan,
        { ...storedInitiation, ...(body.settings as object ?? {}) } as never,
        effectiveQualificationSettings(cfg));
      const roles = assessInitiationResourceRoleHolders((body.role_holders as never) ?? {});
      const live = body.competence_rows
        ? competenceGapReport(body.competence_rows as never)
        : ((await this.qualificationGaps()) as { summary: ReturnType<typeof competenceGapReport> }).summary;
      const competenceGapSource = body.competence_rows ? 'caller_rows' : 'live_register';
      const gaps = live;
      const problemsList = [...verdict.problems, ...roles.problems];
      return { preview_only: true, writes: false, ready: problemsList.length === 0,
        problems: problemsList, warnings: [...verdict.warnings, ...roles.warnings],
        dashboard_row: { ...verdict.dashboard_row, ready: problemsList.length === 0 },
        triggers: [...verdict.triggers, ...gaps.triggers], competence_gaps: gaps,
        competence_gap_source: competenceGapSource,
        permissions: INITIATION_RESOURCE_PERMISSIONS,
        settings: effectiveInitiationResourceSettings({ ...storedInitiation, ...(body.settings as object ?? {}) }),
        caller_scope: { regions: regions ?? 'all' } };
    } catch (e) {
      throw problems.validation([{ path: '/plan', code: 'invalid', message: e instanceof Error ? e.message : 'Initiation assessment refused.' }]);
    }
  }

  /** INIT-AI: governed AI draft under the caller's own permission and
   * scope; enabled only by the stored admin setting. No commit,
   * assignment, approve, submit, send or activate door for AI. */
  async initiationAiDraft(auth: AuthContext, body: Record<string, unknown>): Promise<unknown> {
    const regions = await this.access.regions('sites', 'view');
    if (regions && regions.length === 0) throw problems.forbidden('action_forbidden', 'You need view on sites for an initiation AI draft.');
    const cfg = await this.getSettings();
    try {
      const draft = buildInitiationResourceAiDraft({ ...body, proposed_by: auth.user.id,
        settings: { ai_draft_enabled: cfg.initiation_ai_draft_enabled === true
          || effectiveInitiationResourceSettings(cfg.initiation ?? {}).ai_draft_enabled } } as never);
      return { preview_only: true, writes: false, draft,
        review_roles: ['pmo_controlling', 'senior_supplier', 'quality'],
        approve_roles: ['executive_sponsor', 'steering_board', 'senior_supplier'],
        forbidden_ai_actions: ['approve', 'submit', 'send', 'activate', 'commit', 'assign'],
        caller_scope: { user_id: auth.user.id, regions: regions ?? 'all' } };
    } catch (e) {
      throw problems.validation([{ path: '/draft', code: 'invalid', message: e instanceof Error ? e.message : 'AI draft refused.' }]);
    }
  }

  /** INIT-AI persisted (12222): save in the one initiation draft store. */
  async initiationDraftCreate(auth: AuthContext, body: Record<string, unknown>): Promise<unknown> {
    const preview = await this.initiationAiDraft(auth, body) as { draft: Record<string, unknown> };
    const payload = { ...preview.draft, surface_link: '/pmo/allocations' };
    return { preview_only: false, writes: true,
      draft: await this.callJ(Prisma.sql`SELECT initiation_draft_save('resource', ${JSON.stringify(payload)}::jsonb) AS j`),
      permissions: INITIATION_RESOURCE_PERMISSIONS, caller_scope: { user_id: auth.user.id } };
  }
  async initiationDraftList(q: Record<string, unknown>): Promise<unknown> {
    const regions = await this.access.regions('sites', 'view');
    if (regions && regions.length === 0) throw problems.forbidden('action_forbidden', 'You need view on sites for initiation drafts.');
    return this.callJ(Prisma.sql`SELECT initiation_draft_list('resource',
      ${typeof q.initiation_card_ref === 'string' ? q.initiation_card_ref : null}::text,
      ${typeof q.status === 'string' ? q.status : null}::text) AS j`);
  }
  async initiationDraftGet(id: string): Promise<unknown> {
    return this.callJ(Prisma.sql`SELECT initiation_draft_get(${this.id(id)}::uuid) AS j`);
  }
  async initiationDraftTransition(id: string, body: Record<string, unknown>): Promise<unknown> {
    return this.callJ(Prisma.sql`SELECT initiation_draft_transition(${this.id(id)}::uuid,
      ${String(body.action ?? '')}::text,
      ${typeof body.current_version === 'number' ? body.current_version : null}::int,
      ${typeof body.reason === 'string' ? body.reason : null}::text) AS j`);
  }

  async initiationRoles(body: Record<string, unknown>): Promise<unknown> {
    const regions = await this.access.regions('sites', 'view');
    if (regions && regions.length === 0) throw problems.forbidden('action_forbidden', 'You need view on sites for the role matrix.');
    return { matrix: INITIATION_RESOURCE_ROLE_MATRIX,
      holders: assessInitiationResourceRoleHolders((body.role_holders as never) ?? {}),
      verdict: body.role && body.action ? initiationResourceAuthority(body as never) : null };
  }

  private id(v: string): string {
    if (!uuidSchema.safeParse(v).success) throw problems.notFound();
    return v;
  }

}
