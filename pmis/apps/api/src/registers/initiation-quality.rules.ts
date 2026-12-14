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
export const INITIATION_QUALITY_SETTINGS_DEFAULTS: InitiationQualitySettings = {
  enabled: true,
  plan_required: true,
  min_acceptance_criteria: 1,
  min_qc_checkpoints: 1,
  require_measurable_criteria: true,
  require_independent_effectiveness_reviewer: true,
  ai_draft_enabled: false,
  notify_on_blocked: true,
};
/** Unknown or wrongly-typed keys refuse; empty list = valid patch. */
export function validateInitiationQualitySettings(patch: unknown): string[] {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return ['settings_object_required'];
  const bad: string[] = [];
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (!(k in INITIATION_QUALITY_SETTINGS_DEFAULTS)) bad.push(k);
    else if (typeof v !== typeof INITIATION_QUALITY_SETTINGS_DEFAULTS[k as keyof InitiationQualitySettings]) bad.push(k);
  }
  return bad;
}
export function effectiveInitiationQualitySettings(stored: unknown): InitiationQualitySettings {
  const out = { ...INITIATION_QUALITY_SETTINGS_DEFAULTS };
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const k of Object.keys(out) as (keyof InitiationQualitySettings)[]) {
      const v = (stored as Record<string, unknown>)[k];
      if (typeof v === typeof out[k]) (out as Record<string, unknown>)[k] = v;
    }
  }
  out.min_acceptance_criteria = Math.min(200, Math.max(0, Math.trunc(out.min_acceptance_criteria)));
  out.min_qc_checkpoints = Math.min(200, Math.max(0, Math.trunc(out.min_qc_checkpoints)));
  return out;
}

export interface InitiationAcceptanceCriterion {
  ref: string;
  statement: string;
  /** Measurable target, e.g. "VSWR <= 1.5 on 100% of feeders". */
  measure: string | null;
  owner_id: string | null;
  evidence_required: string | null;
  gate_ref: string | null;
  requirement_ref: string | null;
}
export interface InitiationQcCheckpoint {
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

export interface InitiationTrigger {
  kind: string;
  dedupe_key: string;
  audit_event: string;
  notify: boolean;
}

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
  const ready = problems.length === 0;
  const base = `initiation-quality:${plan.initiation_card_ref}`;
  const triggers: InitiationTrigger[] = [{
    kind: ready ? 'initiation_quality_plan_ready' : 'initiation_quality_plan_blocked',
    dedupe_key: `${base}:${ready ? 'ready' : 'blocked'}:${problems.join(',')}`,
    audit_event: ready ? 'quality.initiation.plan_ready' : 'quality.initiation.plan_blocked',
    notify: cfg.notify_on_blocked && !ready,
  }];
  for (const sev of plan.declared_ncr_severities.filter((s) => severityOpensNcr(capaCfg, s))) {
    triggers.push({
      kind: 'initiation_ncr_sla_declared',
      dedupe_key: `${base}:ncr-sla:${sev}:${capaDueDate(capaCfg, sev, todayIso)}`,
      audit_event: 'quality.initiation.ncr_sla_declared',
      notify: false,
    });
  }
  return {
    ready,
    problems,
    warnings,
    dashboard_row: {
      project_ref: plan.project_ref,
      initiation_card_ref: plan.initiation_card_ref,
      plc_stage_ref: plan.plc_stage_ref,
      plc_gate_ref: plan.plc_gate_ref,
      surface: 'pmo_dashboard',
      ready,
      acceptance_criteria: plan.criteria.length,
      qc_checkpoints: plan.checkpoints.length,
      hold_points: plan.checkpoints.filter((q) => q.hold_point).length,
      declared_ncr_severities: plan.declared_ncr_severities,
      critical_blocks_acceptance: capaCfg.critical_blocks_acceptance,
      plan_owner_id: plan.plan_owner_id,
      acceptance_owner_id: plan.acceptance_owner_id,
      blockers: problems,
    },
    triggers,
  };
}

/* --- Governed AI draft: plan or quality/acceptance record ------------ */
export type InitiationQualityDraftStatus = 'draft' | 'in_review' | 'approved' | 'rejected' | 'undone';
export interface InitiationQualityAiDraft {
  status: InitiationQualityDraftStatus;
  official: false; // a draft is never the official record or acceptance
  target_place: string; // where approval would write, e.g. quality.initiation_plan
  target_ref: string;
  initiation_card_ref: string;
  project_ref: string;
  plc_stage_ref: string | null;
  plc_gate_ref: string | null;
  values: Record<string, unknown>;
  attributes: Record<string, unknown>;
  relations: Record<string, string[]>;
  owner_id: string | null;
  dates: Record<string, string | null>;
  dependencies: string[];
  evidence_refs: string[];
  sources: Record<string, string>; // per field: source ref or 'inference'
  diff: { field: string; before: unknown; after: unknown; source: string }[];
  base_version: number;
  idempotency_key: string;
  audit_event: string;
  proposed_by: string;
  reviewed_by: string | null;
  approved_by: string | null;
}

export function buildInitiationQualityAiDraft(input: {
  target_place: string;
  target_ref: string;
  initiation_card_ref: string;
  project_ref: string;
  plc_stage_ref?: string | null;
  plc_gate_ref?: string | null;
  current: Record<string, unknown>;
  proposed: Record<string, unknown>;
  attributes?: Record<string, unknown>;
  relations?: Record<string, string[]>;
  owner_id?: string | null;
  dates?: Record<string, string | null>;
  dependencies?: string[];
  evidence_refs?: string[];
  sources: Record<string, string>;
  base_version: number;
  proposed_by: string;
  settings?: Partial<InitiationQualitySettings>;
}): InitiationQualityAiDraft {
  const cfg = effectiveInitiationQualitySettings({ ...INITIATION_QUALITY_SETTINGS_DEFAULTS, ...(input.settings ?? {}) });
  if (!cfg.ai_draft_enabled) throw new Error('ai_draft_disabled: an admin enables initiation quality AI drafts first');
  if (!input.target_place?.trim() || !input.target_ref?.trim()) throw new Error('draft_target_required');
  if (!input.initiation_card_ref?.trim() || !input.project_ref?.trim()) throw new Error('draft_relation_required');
  const diff = Object.keys(input.proposed)
    .filter((f) => JSON.stringify(input.current[f] ?? null) !== JSON.stringify(input.proposed[f] ?? null))
    .sort()
    .map((field) => {
      const source = input.sources[field];
      if (!source?.trim()) throw new Error(`draft_source_required:${field}`);
      return { field, before: input.current[field] ?? null, after: input.proposed[field], source };
    });
  if (!diff.length) throw new Error('draft_empty: proposed values change nothing');
  return {
    status: 'draft',
    official: false,
    target_place: input.target_place,
    target_ref: input.target_ref,
    initiation_card_ref: input.initiation_card_ref,
    project_ref: input.project_ref,
    plc_stage_ref: input.plc_stage_ref ?? null,
    plc_gate_ref: input.plc_gate_ref ?? null,
    values: { ...input.proposed },
    attributes: input.attributes ?? {},
    relations: input.relations ?? {},
    owner_id: input.owner_id ?? null,
    dates: input.dates ?? {},
    dependencies: input.dependencies ?? [],
    evidence_refs: input.evidence_refs ?? [],
    sources: { ...input.sources },
    diff,
    base_version: input.base_version,
    idempotency_key: `initiation-quality-draft:${input.initiation_card_ref}:${input.target_ref}:v${input.base_version}`,
    audit_event: 'quality.initiation.ai_draft_created',
    proposed_by: input.proposed_by,
    reviewed_by: null,
    approved_by: null,
  };
}

/** Review/approve/reject/undo with current-permission re-check. AI
 * actors may only propose; approval needs the approve permission and a
 * human who is not the proposer. No official use, acceptance
 * commitment, NCR closure or sending before that. */
export function transitionInitiationQualityAiDraft(
  draft: InitiationQualityAiDraft,
  action: 'submit_review' | 'approve' | 'reject' | 'undo',
  actor: { id: string; kind: 'human' | 'ai'; permissions: readonly string[] },
  currentVersion?: number,
): InitiationQualityAiDraft & { revert_patch?: Record<string, unknown> } {
  const need = action === 'approve' || action === 'undo'
    ? INITIATION_QUALITY_PERMISSIONS.approve
    : INITIATION_QUALITY_PERMISSIONS.review;
  if (actor.kind === 'ai') throw new Error('ai_cannot_decide: AI drafts, a permitted human decides');
  if (!actor.permissions.includes(need)) throw new Error(`missing_current_permission:${need}`);
  if (action === 'submit_review') {
    if (draft.status !== 'draft') throw new Error(`draft_not_submittable:${draft.status}`);
    return { ...draft, status: 'in_review', audit_event: 'quality.initiation.ai_draft_in_review' };
  }
  if (action === 'approve') {
    if (draft.status !== 'in_review') throw new Error(`draft_not_approvable:${draft.status}`);
    if (actor.id === draft.proposed_by) throw new Error('approver_must_differ_from_proposer');
    if (currentVersion !== undefined && currentVersion !== draft.base_version) {
      throw new Error('draft_stale: the record changed since the draft; re-draft on the current version');
    }
    if (!draft.owner_id) throw new Error('draft_owner_required');
    return { ...draft, status: 'approved', reviewed_by: actor.id, approved_by: actor.id, audit_event: 'quality.initiation.ai_draft_approved' };
  }
  if (action === 'reject') {
    if (draft.status !== 'in_review' && draft.status !== 'draft') throw new Error(`draft_not_rejectable:${draft.status}`);
    return { ...draft, status: 'rejected', reviewed_by: actor.id, audit_event: 'quality.initiation.ai_draft_rejected' };
  }
  if (draft.status !== 'approved') throw new Error(`draft_not_undoable:${draft.status}`);
  const revert_patch: Record<string, unknown> = {};
  for (const d of draft.diff) revert_patch[d.field] = d.before;
  return { ...draft, status: 'undone', audit_event: 'quality.initiation.ai_draft_undone', revert_patch };
}

/** Gate for every official/acceptance/send use of a drafted plan/record. */
export function assertInitiationQualityDraftApproved(draft: InitiationQualityAiDraft): void {
  if (draft.status !== 'approved') {
    throw new Error(`draft_not_approved:${draft.status} — no official record, acceptance or sending before approval`);
  }
}
