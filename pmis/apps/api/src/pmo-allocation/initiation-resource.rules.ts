/**
 * Project-initiation Resource/Team/Competence plan (Ahmed, 2026-12-14):
 * the initiation slice of this carrier. Allocation, request-and-commit,
 * workforce planning and qualification eligibility already live here;
 * this module adds only what initiation needs and nothing parallel:
 * whether the resource plan on the initiation card is complete enough
 * to approve (critical roles named and owned, dated FTE demand, a
 * competent holder or a dated hiring/contracting action for every
 * critical role, ongoing competence review), how it projects to
 * PMO/Dashboard and PLC gates, which automation triggers it emits, and
 * the governed AI-draft lifecycle for drafting the plan or a
 * team/competence record. Competence verdicts come from
 * qualification.rules — one calculator, no second eligibility engine.
 * An AI draft is never official, never a commitment (no request, commit
 * or assignment) and never sent before a permitted human approves it.
 */
import {
  effectiveQualificationSettings, qualificationEligibility,
  type CompetencyRow,
  type QualificationSettings,
} from './qualification.rules';
import {
  assertInitiationDraftApproved, assessInitiationRoleHolders, buildInitiationAiDraft,
  effectiveInitiationSettings, initiationAuthority, initiationPlanVerdict,
  transitionInitiationAiDraft, validateInitiationSettings,
  INITIATION_ROLE_MATRIX,
  type InitiationAction, type InitiationAiDraft, type InitiationDraftConfig,
  type InitiationDraftInput, type InitiationDraftStatus, type InitiationRole as InitiationAuthorityRole,
  type InitiationTrigger as CoreInitiationTrigger,
} from '../common/initiation';

export const INITIATION_RESOURCE_PERMISSIONS = {
  view: 'pmo.allocation.initiation.view',
  edit: 'pmo.allocation.initiation.edit',
  review: 'pmo.allocation.initiation.review',
  approve: 'pmo.allocation.initiation.approve',
  settings: 'admin.settings',
} as const;

export interface InitiationResourceSettings {
  enabled: boolean;
  plan_required: boolean;
  require_critical_role_holder: boolean;
  require_competence_evidence: boolean;
  competence_review_cadence_days: number;
  ai_draft_enabled: boolean;
  notify_on_blocked: boolean;
}
const INITIATION_RESOURCE_SETTINGS_DEFAULTS: InitiationResourceSettings = {
  enabled: true,
  plan_required: true,
  require_critical_role_holder: true,
  require_competence_evidence: true,
  competence_review_cadence_days: 90,
  ai_draft_enabled: false,
  notify_on_blocked: true,
};
export function validateInitiationResourceSettings(patch: unknown): string[] {
  return validateInitiationSettings(INITIATION_RESOURCE_SETTINGS_DEFAULTS, patch);
}
export function effectiveInitiationResourceSettings(stored: unknown): InitiationResourceSettings {
  return effectiveInitiationSettings(INITIATION_RESOURCE_SETTINGS_DEFAULTS, stored, (out) => {
    out.competence_review_cadence_days = Math.min(730, Math.max(1, Math.trunc(out.competence_review_cadence_days)));
  });
}

interface InitiationRole {
  ref: string;
  title: string;
  critical: boolean;
  skill_code: string | null;
  fte: number;
  start_date: string | null;
  end_date: string | null;
  role_owner_id: string | null;
  holder_id: string | null;
  holder_competencies: CompetencyRow[];
  /** Dated hiring/contracting action when no holder is named yet. */
  fill_action: { owner_id: string | null; due_date: string | null } | null;
  deputy_id: string | null;
}
export interface InitiationResourcePlan {
  project_ref: string;
  initiation_card_ref: string;
  plc_stage_ref: string | null;
  plc_gate_ref: string | null;
  plan_owner_id: string | null;
  team_lead_id: string | null;
  roles: InitiationRole[];
  next_competence_review_date: string | null;
}

export type InitiationTrigger = CoreInitiationTrigger;

/** Completeness verdict for the initiation Resource/Team plan. Problems
 * block initiation approval; warnings (expiring competence, missing
 * deputy) never do. Dashboard row and triggers are projections and
 * contracts only — sending stays with the centralized notifications
 * unit, assignment with the allocation doors of this carrier. */
export function assessInitiationResourcePlan(
  plan: InitiationResourcePlan,
  settings?: Partial<InitiationResourceSettings>,
  qualification?: Partial<QualificationSettings>,
): { ready: boolean; problems: string[]; warnings: string[]; dashboard_row: Record<string, unknown>; triggers: InitiationTrigger[] } {
  const cfg = effectiveInitiationResourceSettings({ ...INITIATION_RESOURCE_SETTINGS_DEFAULTS, ...(settings ?? {}) });
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!cfg.enabled) problems.push('initiation_resource_disabled');
  if (!plan.project_ref?.trim()) problems.push('project_ref_required');
  if (!plan.initiation_card_ref?.trim()) problems.push('initiation_card_ref_required');
  if (cfg.plan_required) {
    if (!plan.plan_owner_id) problems.push('plan_owner_required');
    if (!plan.team_lead_id) problems.push('team_lead_required');
    if (!plan.roles.length) problems.push('roles_required');
    if (!plan.roles.some((r) => r.critical)) problems.push('critical_roles_required');
    if (!plan.next_competence_review_date) problems.push('next_competence_review_date_required');
  }
  let unfilledCritical = 0;
  for (const r of plan.roles) {
    if (!r.role_owner_id) problems.push(`role_owner_required:${r.ref}`);
    if (!(r.fte > 0)) problems.push(`role_fte_required:${r.ref}`);
    if (!r.start_date || !r.end_date || r.end_date < r.start_date) problems.push(`role_dates_invalid:${r.ref}`);
    if (!r.critical) continue;
    if (!r.skill_code) problems.push(`critical_skill_required:${r.ref}`);
    if (!r.deputy_id) warnings.push(`critical_role_without_deputy:${r.ref}`);
    if (!r.holder_id) {
      unfilledCritical += 1;
      if (cfg.require_critical_role_holder) {
        if (!r.fill_action?.owner_id || !r.fill_action?.due_date) {
          problems.push(`critical_role_unfilled:${r.ref}`);
        } else {
          warnings.push(`critical_role_fill_action_due:${r.ref}:${r.fill_action.due_date}`);
        }
      }
      continue;
    }
    if (cfg.require_competence_evidence && r.skill_code && r.start_date && r.end_date) {
      const verdict = qualificationEligibility({
        skill_code: r.skill_code,
        competencies: r.holder_competencies,
        start_date: r.start_date,
        end_date: r.end_date,
        settings: (() => { const q = effectiveQualificationSettings(qualification);
          return { ...q, qualification_mode: q.qualification_mode === 'off' ? 'block' as const : q.qualification_mode,
            qualification_guard_enabled: true,
            critical_skill_codes: [...new Set([...q.critical_skill_codes, r.skill_code.toLowerCase()])] }; })(),
      });
      if (verdict.blocked) problems.push(`holder_not_competent:${r.ref}:${verdict.status}`);
      else if (verdict.warning) warnings.push(`holder_competence_warning:${r.ref}:${verdict.status}:${verdict.valid_until ?? ''}`);
    }
  }
  const base = `initiation-resource:${plan.initiation_card_ref}`;
  const extraTriggers: InitiationTrigger[] = [];
  if (plan.next_competence_review_date) {
    extraTriggers.push({
      kind: 'initiation_competence_review_due',
      dedupe_key: `${base}:competence-review:${plan.next_competence_review_date}`,
      audit_event: 'pmo.allocation.initiation.competence_review_due',
      notify: true,
    });
  }
  for (const r of plan.roles.filter((x) => x.critical && !x.holder_id && x.fill_action?.due_date)) {
    extraTriggers.push({
      kind: 'initiation_critical_role_fill_due',
      dedupe_key: `${base}:fill:${r.ref}:${r.fill_action?.due_date}`,
      audit_event: 'pmo.allocation.initiation.critical_role_fill_due',
      notify: true,
    });
  }
  return initiationPlanVerdict({
    plan, problems, warnings,
    notifyOnBlocked: cfg.notify_on_blocked,
    base: 'initiation-resource',
    kindPrefix: 'initiation_resource_plan',
    auditPrefix: 'pmo.allocation.initiation',
    extraTriggers,
    dashboardFields: {
      roles: plan.roles.length,
      critical_roles: plan.roles.filter((r) => r.critical).length,
      unfilled_critical_roles: unfilledCritical,
      total_fte: Math.round(plan.roles.reduce((s, r) => s + (r.fte > 0 ? r.fte : 0), 0) * 100) / 100,
      plan_owner_id: plan.plan_owner_id,
      next_competence_review_date: plan.next_competence_review_date,
    },
  });
}

/* --- Governed AI draft: plan or team/competence record --------------- */
type InitiationResourceDraftStatus = InitiationDraftStatus;
export type InitiationResourceAiDraft = InitiationAiDraft;

const DRAFT_CFG: InitiationDraftConfig = {
  permissions: INITIATION_RESOURCE_PERMISSIONS,
  auditPrefix: 'pmo.allocation.initiation',
  idempotencyPrefix: 'initiation-resource-draft',
  disabledMessage: 'ai_draft_disabled: an admin enables initiation resource AI drafts first',
  assertMessage: 'no official record, commitment or sending before approval',
};

export function buildInitiationResourceAiDraft(
  input: InitiationDraftInput & { settings?: Partial<InitiationResourceSettings> },
): InitiationResourceAiDraft {
  const cfg = effectiveInitiationResourceSettings({ ...INITIATION_RESOURCE_SETTINGS_DEFAULTS, ...(input.settings ?? {}) });
  return buildInitiationAiDraft(DRAFT_CFG, cfg.ai_draft_enabled, input);
}

/** Review/approve/reject/undo with current-permission re-check (one owner
 * in common/initiation). AI actors may only propose; no official use,
 * commitment or sending before a permitted human approves. */
export function transitionInitiationResourceAiDraft(
  draft: InitiationResourceAiDraft,
  action: 'submit_review' | 'approve' | 'reject' | 'undo',
  actor: { id: string; kind: 'human' | 'ai'; permissions: readonly string[] },
  currentVersion?: number,
): InitiationResourceAiDraft & { revert_patch?: Record<string, unknown> } {
  return transitionInitiationAiDraft(DRAFT_CFG, draft, action, actor, currentVersion);
}

/** Gate for every official/commitment/send use of a drafted plan/record. */
export function assertInitiationResourceDraftApproved(draft: InitiationResourceAiDraft): void {
  assertInitiationDraftApproved(DRAFT_CFG, draft);
}

/* --- Role authority (decisions 318-320): one model, owned in
 * common/initiation; these names keep this slice's public surface. --- */
export type InitiationResourceRole = InitiationAuthorityRole;
export type InitiationResourceAction = InitiationAction;
export const INITIATION_RESOURCE_ROLE_MATRIX = INITIATION_ROLE_MATRIX;
export const initiationResourceAuthority = initiationAuthority;
export const assessInitiationResourceRoleHolders = assessInitiationRoleHolders;

/* --- Competence gap report (PMI-07 / INIT-05) ------------------------- */
/** Rows are live verdicts (one per person and critical skill, computed by
 * qualification.rules from the Competencies register); this only counts
 * them and names one deduped trigger per gap or expiring qualification. */
export function competenceGapReport(rows: {
  person_id: string | null; person_name: string | null; skill_code: string;
  status: string; valid_until: string | null; critical: boolean;
  level?: string | null; min_level?: string | null; waiver_until?: string | null;
}[]): { total: number; eligible: number; waived: number; gaps: typeof rows; expiring_soon: typeof rows;
  by_skill: Record<string, { total: number; gaps: number; expiring_soon: number }>; triggers: InitiationTrigger[] } {
  const gapStatuses = ['expired', 'missing', 'below_min_level', 'certificate_missing',
    'evidence_missing', 'expiry_missing', 'proof_missing', 'proof_no_expiry'];
  const gaps = rows.filter((r) => gapStatuses.includes(r.status));
  const expiring = rows.filter((r) => r.status === 'expiring_soon');
  const waived = rows.filter((r) => ['waived', 'exempt'].includes(r.status));
  const by_skill: Record<string, { total: number; gaps: number; expiring_soon: number }> = {};
  for (const r of rows) {
    const bucket = (by_skill[r.skill_code] ??= { total: 0, gaps: 0, expiring_soon: 0 });
    bucket.total += 1;
    if (gaps.includes(r)) bucket.gaps += 1;
    if (expiring.includes(r)) bucket.expiring_soon += 1;
  }
  const seen = new Set<string>();
  const triggers: InitiationTrigger[] = [];
  for (const t of [
    ...gaps.filter((r) => r.critical).map((r) => ({ kind: 'critical_competence_gap',
      dedupe_key: `competence-gap:${r.person_id ?? r.person_name}:${r.skill_code}:${r.status}`,
      audit_event: 'pmo.allocation.initiation.competence_gap', notify: true })),
    ...expiring.map((r) => ({ kind: 'competence_expiring_soon',
      dedupe_key: `competence-expiry:${r.person_id ?? r.person_name}:${r.skill_code}:${r.valid_until}`,
      audit_event: 'pmo.allocation.initiation.competence_expiring', notify: true })),
    ...waived.map((r) => ({ kind: 'competence_waiver_expiring',
      dedupe_key: `competence-waiver:${r.person_id ?? r.person_name}:${r.skill_code}:${r.waiver_until ?? r.valid_until}`,
      audit_event: 'pmo.allocation.initiation.competence_waiver', notify: true })),
  ]) {
    if (seen.has(t.dedupe_key)) continue;
    seen.add(t.dedupe_key);
    triggers.push(t);
  }
  return { total: rows.length, eligible: rows.length - gaps.length, waived: waived.length, gaps,
    expiring_soon: expiring, by_skill, triggers };
}
