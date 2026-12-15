/**
 * Project-initiation Quality/Acceptance plan (Ahmed, 2026-12-14): the
 * initiation slice of this carrier. The Quality register chain
 * (failed QC/ITP -> NCR -> CAPA -> independent effectiveness
 * verification, conditional pass, blocking NCRs) already lives here in
 * quality-capa.rules and the registers doors; this module adds only
 * what initiation needs and nothing parallel: whether the
 * Quality/Acceptance plan on the initiation card is complete enough to
 * approve (measurable acceptance criteria with owners and evidence, QC
 * checkpoints, the NCR/CAPA path and its effectiveness verification
 * named before work starts), how it projects to PMO/Dashboard and PLC
 * gates, which automation triggers it emits, and the governed AI-draft
 * lifecycle for drafting the plan or a quality/acceptance record. SLA,
 * severity and independence verdicts come from quality-capa.rules —
 * one calculator, no second CAPA engine. An AI draft is never
 * official, never an acceptance commitment and never sent before a
 * permitted human approves it; a draft never closes an NCR.
 */
import {
  capaDueDate,
  qualityCapaSettings,
  severityOpensNcr,
  type QualityCapaSettings,
} from './quality-capa.rules';
import {
  assertInitiationDraftApproved, assessInitiationRoleHolders, buildInitiationAiDraft,
  effectiveInitiationSettings, initiationAuthority, initiationPlanVerdict,
  transitionInitiationAiDraft, validateInitiationSettings,
  INITIATION_ROLE_MATRIX,
  type InitiationAction, type InitiationAiDraft, type InitiationDraftConfig,
  type InitiationDraftInput, type InitiationDraftStatus, type InitiationRole,
  type InitiationTrigger as CoreInitiationTrigger,
} from '../common/initiation';

export const INITIATION_QUALITY_PERMISSIONS = {
  view: 'quality.initiation.view',
  edit: 'quality.initiation.edit',
  review: 'quality.initiation.review',
  approve: 'quality.initiation.approve',
  settings: 'admin.settings',
} as const;

export interface InitiationQualitySettings {
  enabled: boolean;
  plan_required: boolean;
  min_acceptance_criteria: number;
  min_qc_checkpoints: number;
  require_measurable_criteria: boolean;
  require_independent_effectiveness_reviewer: boolean;
  ai_draft_enabled: boolean;
  notify_on_blocked: boolean;
}
const INITIATION_QUALITY_SETTINGS_DEFAULTS: InitiationQualitySettings = {
  enabled: true,
  plan_required: true,
  min_acceptance_criteria: 1,
  min_qc_checkpoints: 1,
  require_measurable_criteria: true,
  require_independent_effectiveness_reviewer: true,
  ai_draft_enabled: false,
  notify_on_blocked: true,
};
export function validateInitiationQualitySettings(patch: unknown): string[] {
  return validateInitiationSettings(INITIATION_QUALITY_SETTINGS_DEFAULTS, patch);
}
export function effectiveInitiationQualitySettings(stored: unknown): InitiationQualitySettings {
  return effectiveInitiationSettings(INITIATION_QUALITY_SETTINGS_DEFAULTS, stored, (out) => {
    out.min_acceptance_criteria = Math.min(200, Math.max(0, Math.trunc(out.min_acceptance_criteria)));
    out.min_qc_checkpoints = Math.min(200, Math.max(0, Math.trunc(out.min_qc_checkpoints)));
  });
}

interface InitiationAcceptanceCriterion {
  ref: string;
  statement: string;
  /** Measurable target, e.g. "VSWR <= 1.5 on 100% of feeders". */
  measure: string | null;
  owner_id: string | null;
  evidence_required: string | null;
  gate_ref: string | null;
  requirement_ref: string | null;
}
interface InitiationQcCheckpoint {
  ref: string;
  title: string;
  record_type: 'qc' | 'itp' | 'snag';
  owner_id: string | null;
  stage_ref: string | null;
  hold_point: boolean;
}
export interface InitiationQualityPlan {
  project_ref: string;
  initiation_card_ref: string;
  plc_stage_ref: string | null;
  plc_gate_ref: string | null;
  plan_owner_id: string | null;
  acceptance_owner_id: string | null;
  /** Who verifies CAPA effectiveness; must differ from plan/acceptance
   * owners when independence is required (quality-capa rule). */
  effectiveness_reviewer_id: string | null;
  criteria: InitiationAcceptanceCriterion[];
  checkpoints: InitiationQcCheckpoint[];
  /** Severities the plan declares as NCR-opening; checked against the
   * stored quality_capa settings, never a second severity table. */
  declared_ncr_severities: string[];
}

export type InitiationTrigger = CoreInitiationTrigger;

/** Completeness verdict for the initiation Quality/Acceptance plan.
 * Problems block initiation approval; warnings never do. The dashboard
 * row and triggers are projections/contracts only — NCR raising, CAPA
 * closure and sending stay with the existing register and notification
 * doors. */
export function assessInitiationQualityPlan(
  plan: InitiationQualityPlan,
  settings?: Partial<InitiationQualitySettings>,
  capa?: Partial<QualityCapaSettings>,
  todayIso = '2026-12-14',
): { ready: boolean; problems: string[]; warnings: string[]; dashboard_row: Record<string, unknown>; triggers: InitiationTrigger[] } {
  const cfg = effectiveInitiationQualitySettings({ ...INITIATION_QUALITY_SETTINGS_DEFAULTS, ...(settings ?? {}) });
  const capaCfg = qualityCapaSettings({ ...qualityCapaSettings(undefined), ...(capa ?? {}) });
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!cfg.enabled) problems.push('initiation_quality_disabled');
  if (!plan.project_ref?.trim()) problems.push('project_ref_required');
  if (!plan.initiation_card_ref?.trim()) problems.push('initiation_card_ref_required');
  if (cfg.plan_required) {
    if (!plan.plan_owner_id) problems.push('plan_owner_required');
    if (!plan.acceptance_owner_id) problems.push('acceptance_owner_required');
    if (plan.criteria.length < cfg.min_acceptance_criteria) {
      problems.push(`acceptance_criteria_below_minimum:${cfg.min_acceptance_criteria}`);
    }
    if (plan.checkpoints.length < cfg.min_qc_checkpoints) {
      problems.push(`qc_checkpoints_below_minimum:${cfg.min_qc_checkpoints}`);
    }
    if (!plan.declared_ncr_severities.length) problems.push('ncr_path_required');
  }
  for (const c of plan.criteria) {
    if (!c.owner_id) problems.push(`criterion_owner_required:${c.ref}`);
    if (!c.evidence_required) problems.push(`criterion_evidence_required:${c.ref}`);
    if (cfg.require_measurable_criteria && !c.measure?.trim()) problems.push(`criterion_measure_required:${c.ref}`);
    if (!c.requirement_ref) warnings.push(`criterion_without_requirement_trace:${c.ref}`);
    if (!c.gate_ref) warnings.push(`criterion_without_gate:${c.ref}`);
  }
  for (const q of plan.checkpoints) {
    if (!q.owner_id) problems.push(`checkpoint_owner_required:${q.ref}`);
  }
  if (!plan.checkpoints.some((q) => q.hold_point)) warnings.push('no_hold_point_checkpoint');
  for (const sev of plan.declared_ncr_severities) {
    if (!severityOpensNcr(capaCfg, sev)) {
      problems.push(`declared_severity_does_not_open_ncr:${sev}`);
    }
  }
  if (cfg.require_independent_effectiveness_reviewer || capaCfg.independent_reviewer) {
    if (!plan.effectiveness_reviewer_id) problems.push('effectiveness_reviewer_required');
    else if (
      plan.effectiveness_reviewer_id === plan.plan_owner_id ||
      plan.effectiveness_reviewer_id === plan.acceptance_owner_id
    ) problems.push('effectiveness_reviewer_not_independent');
  }
  const base = `initiation-quality:${plan.initiation_card_ref}`;
  const extraTriggers: InitiationTrigger[] = plan.declared_ncr_severities
    .filter((s) => severityOpensNcr(capaCfg, s))
    .map((sev) => ({
      kind: 'initiation_ncr_sla_declared',
      dedupe_key: `${base}:ncr-sla:${sev}:${capaDueDate(capaCfg, sev, todayIso)}`,
      audit_event: 'quality.initiation.ncr_sla_declared',
      notify: false,
    }));
  return initiationPlanVerdict({
    plan, problems, warnings,
    notifyOnBlocked: cfg.notify_on_blocked,
    base: 'initiation-quality',
    kindPrefix: 'initiation_quality_plan',
    auditPrefix: 'quality.initiation',
    extraTriggers,
    dashboardFields: {
      acceptance_criteria: plan.criteria.length,
      qc_checkpoints: plan.checkpoints.length,
      hold_points: plan.checkpoints.filter((q) => q.hold_point).length,
      declared_ncr_severities: plan.declared_ncr_severities,
      critical_blocks_acceptance: capaCfg.critical_blocks_acceptance,
      plan_owner_id: plan.plan_owner_id,
      acceptance_owner_id: plan.acceptance_owner_id,
    },
  });
}

/* --- Governed AI draft: plan or quality/acceptance record ------------ */
type InitiationQualityDraftStatus = InitiationDraftStatus;
export type InitiationQualityAiDraft = InitiationAiDraft;

const DRAFT_CFG: InitiationDraftConfig = {
  permissions: INITIATION_QUALITY_PERMISSIONS,
  auditPrefix: 'quality.initiation',
  idempotencyPrefix: 'initiation-quality-draft',
  disabledMessage: 'ai_draft_disabled: an admin enables initiation quality AI drafts first',
  assertMessage: 'no official record, acceptance or sending before approval',
};

export function buildInitiationQualityAiDraft(
  input: InitiationDraftInput & { settings?: Partial<InitiationQualitySettings> },
): InitiationQualityAiDraft {
  const cfg = effectiveInitiationQualitySettings({ ...INITIATION_QUALITY_SETTINGS_DEFAULTS, ...(input.settings ?? {}) });
  return buildInitiationAiDraft(DRAFT_CFG, cfg.ai_draft_enabled, input);
}

/** Review/approve/reject/undo with current-permission re-check (one owner
 * in common/initiation). AI actors may only propose; no official use,
 * commitment or sending before a permitted human approves. */
export function transitionInitiationQualityAiDraft(
  draft: InitiationQualityAiDraft,
  action: 'submit_review' | 'approve' | 'reject' | 'undo',
  actor: { id: string; kind: 'human' | 'ai'; permissions: readonly string[] },
  currentVersion?: number,
): InitiationQualityAiDraft & { revert_patch?: Record<string, unknown> } {
  return transitionInitiationAiDraft(DRAFT_CFG, draft, action, actor, currentVersion);
}

/** Gate for every official/commitment/send use of a drafted plan/record. */
export function assertInitiationQualityDraftApproved(draft: InitiationQualityAiDraft): void {
  assertInitiationDraftApproved(DRAFT_CFG, draft);
}

/* --- Role authority (decisions 318-320): one model, owned in
 * common/initiation; these names keep this slice's public surface. --- */
export type InitiationQualityRole = InitiationRole;
export type InitiationQualityAction = InitiationAction;
export const INITIATION_QUALITY_ROLE_MATRIX = INITIATION_ROLE_MATRIX;
export const initiationQualityAuthority = initiationAuthority;
export const assessInitiationQualityRoleHolders = assessInitiationRoleHolders;

/* --- NCR report, recurrence and overdue escalation (PMI-02) ---------- */
export interface NcrReportRow {
  code: string; severity: string; status: string; state: string;
  due_date: string | null; raised_date: string | null;
  linked_record: string | null; site_code: string | null; contractor: string | null;
}
export function ncrEscalationReport(rows: NcrReportRow[], todayIso: string,
  settings?: { overdue_escalation_days?: number; recurrence_escalation_count?: number }): {
  open: NcrReportRow[]; overdue: NcrReportRow[]; escalations: { code: string; reason: string; escalate_to: string }[];
  repeat_groups: { key: string; count: number; codes: string[] }[];
  by_severity: Record<string, number>; by_site: Record<string, number>; by_contractor: Record<string, number>;
  triggers: InitiationTrigger[] } {
  const open = rows.filter((r) => r.state !== 'voided' && !['closed', 'verified'].includes(r.status.trim().toLowerCase()));
  const overdue = open.filter((r) => r.due_date && r.due_date < todayIso);
  const escDays = settings?.overdue_escalation_days ?? 7;
  const recCount = settings?.recurrence_escalation_count ?? 3;
  const escalations: { code: string; reason: string; escalate_to: string }[] = [];
  for (const r of overdue) {
    const days = Math.floor((Date.parse(todayIso) - Date.parse(r.due_date as string)) / 86400000);
    if (days >= escDays) escalations.push({ code: r.code, reason: `capa_overdue_${days}d`, escalate_to: 'quality' });
    if (r.severity.trim().toLowerCase() === 'critical') {
      escalations.push({ code: r.code, reason: 'critical_ncr_overdue_blocks_acceptance', escalate_to: 'steering_board' });
    }
  }
  const groups = new Map<string, string[]>();
  for (const r of rows.filter((x) => x.state !== 'voided')) {
    const key = `${r.site_code ?? ''}:${r.contractor ?? ''}:${r.severity.trim().toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), r.code]);
  }
  const repeat_groups = [...groups.entries()].filter(([, c]) => c.length >= recCount)
    .map(([key, codes]) => ({ key, count: codes.length, codes }));
  for (const g of repeat_groups) {
    escalations.push({ code: g.codes[g.codes.length - 1] as string,
      reason: `recurrence_${g.count}_raise_severity_and_capa`, escalate_to: 'senior_supplier' });
  }
  const count = (f: (r: NcrReportRow) => string | null) => {
    const out: Record<string, number> = {};
    for (const r of open) { const k = f(r) ?? 'unknown'; out[k] = (out[k] ?? 0) + 1; }
    return out;
  };
  return { open, overdue, escalations, repeat_groups,
    by_severity: count((r) => r.severity), by_site: count((r) => r.site_code),
    by_contractor: count((r) => r.contractor),
    triggers: escalations.map((e) => ({ kind: 'ncr_escalation',
      dedupe_key: `ncr-escalation:${e.code}:${e.reason}`,
      audit_event: 'quality.initiation.ncr_escalated', notify: true })) };
}
/** Acceptance gate (INIT-05): criteria/evidence present, no blocking
 * critical NCR, no open conditional-pass condition. Senior User /
 * independent Acceptance decide; AI and PMO never accept. */
export function initiationAcceptanceGate(input: {
  criteria: { ref: string; measure: string | null; evidence_ref: string | null }[];
  blocking_ncr_codes: string[]; open_condition_keys: string[];
}): { may_accept: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!input.criteria.length) problems.push('acceptance_criteria_required');
  for (const c of input.criteria) {
    if (!c.measure?.trim()) problems.push(`criterion_measure_required:${c.ref}`);
    if (!c.evidence_ref?.trim()) problems.push(`criterion_evidence_required:${c.ref}`);
  }
  for (const code of input.blocking_ncr_codes) problems.push(`critical_ncr_blocks_acceptance:${code}`);
  for (const k of input.open_condition_keys) problems.push(`conditional_pass_condition_open:${k}`);
  return { may_accept: problems.length === 0, problems };
}
