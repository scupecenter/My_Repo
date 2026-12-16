/**
 * Project-initiation Risk/Issue plan (Ahmed, 2026-12-14): the initiation
 * slice of this carrier. The cross-project register, appetite/reserve
 * store, PLC gate package and AI proposal door already live here
 * (pmo-risk.rules, plc-risk, plc-risk-doors); this module adds only what
 * initiation needs and nothing parallel: whether the Risk/Issue plan on
 * the initiation card is complete enough to approve (appetite, owners,
 * top risks with owned responses, issue escalation), how it projects to
 * PMO/Dashboard and PLC gates, which automation triggers it emits, and
 * the governed AI-draft lifecycle for drafting the plan or a risk/issue
 * record. An AI draft is never official, never a commitment and never
 * sent before a permitted human approves it.
 */
import { appetiteCheck, type AppetiteLevel } from './pmo-risk.rules';
import { plcRiskBand } from './plc-risk';

export const INITIATION_RISK_PERMISSIONS = {
  view: 'pmo.risk.initiation.view',
  edit: 'pmo.risk.initiation.edit',
  review: 'pmo.risk.initiation.review',
  approve: 'pmo.risk.initiation.approve',
  settings: 'admin.settings',
} as const;

export interface InitiationRiskSettings {
  enabled: boolean;
  plan_required: boolean;
  min_top_risks: number;
  require_within_appetite: boolean;
  require_response_for_high: boolean;
  review_cadence_days: number;
  ai_draft_enabled: boolean;
  notify_on_blocked: boolean;
}
export const INITIATION_RISK_SETTINGS_DEFAULTS: InitiationRiskSettings = {
  enabled: true,
  plan_required: true,
  min_top_risks: 3,
  require_within_appetite: true,
  require_response_for_high: true,
  review_cadence_days: 14,
  ai_draft_enabled: false,
  notify_on_blocked: true,
};
/** Unknown or wrongly-typed keys refuse; empty list = valid patch. */
export function validateInitiationRiskSettings(patch: unknown): string[] {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return ['settings_object_required'];
  const bad: string[] = [];
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (!(k in INITIATION_RISK_SETTINGS_DEFAULTS)) bad.push(k);
    else if (typeof v !== typeof INITIATION_RISK_SETTINGS_DEFAULTS[k as keyof InitiationRiskSettings]) bad.push(k);
  }
  return bad;
}
export function effectiveInitiationRiskSettings(stored: unknown): InitiationRiskSettings {
  const out = { ...INITIATION_RISK_SETTINGS_DEFAULTS };
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const k of Object.keys(out) as (keyof InitiationRiskSettings)[]) {
      const v = (stored as Record<string, unknown>)[k];
      if (typeof v === typeof out[k]) (out as Record<string, unknown>)[k] = v;
    }
  }
  out.min_top_risks = Math.min(50, Math.max(0, Math.trunc(out.min_top_risks)));
  out.review_cadence_days = Math.min(365, Math.max(1, Math.trunc(out.review_cadence_days)));
  return out;
}

export interface InitiationTopRisk {
  ref: string;
  title: string;
  probability: number; // 1..5, scored by plcRiskBand (one calculator)
  impact: number; // 1..5
  owner_id: string | null;
  response_strategy: string | null;
  response_owner_id: string | null;
  response_due_date: string | null;
  probability_pct?: number;
  impact_amount?: number;
}
export interface InitiationRiskPlan {
  project_ref: string;
  initiation_card_ref: string;
  plc_stage_ref: string | null;
  plc_gate_ref: string | null;
  plan_owner_id: string | null;
  issue_escalation_owner_id: string | null;
  appetite_level: AppetiteLevel | null;
  max_exposure: number | null;
  max_critical_risks: number | null;
  reserve_remaining: number;
  exposure: number;
  top_risks: InitiationTopRisk[];
  next_review_date: string | null;
}

export interface InitiationTrigger {
  kind: string;
  dedupe_key: string;
  audit_event: string;
  notify: boolean;
}


/* --- Strict input validation (audit 12): every public rule entry
 * validates types/ranges itself; a wrongly-typed caller value refuses
 * with a named error instead of flowing into scoring or SQL. --- */
const APPETITE_LEVEL_SET = new Set(['averse', 'minimal', 'cautious', 'moderate', 'open', 'hungry']);
const RAID_KINDS = new Set(['risk', 'issue', 'assumption', 'constraint', 'dependency']);
const RAID_STATUSES = new Set(['open', 'confirmed', 'invalidated', 'materialised', 'closed']);
function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function badInput(field: string): never { throw new Error(`invalid_input:${field}`); }
function checkOptString(v: unknown, field: string): void {
  if (v !== undefined && v !== null && (typeof v !== 'string' || v.length > 500)) badInput(field);
}
function checkDate(v: unknown, field: string): void {
  if (v === undefined || v === null) return;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)
      || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) badInput(field);
}
function checkAmount(v: unknown, field: string, nullable = false): void {
  if (nullable && (v === undefined || v === null)) return;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) badInput(field);
}
function validateInitiationPlan(plan: InitiationRiskPlan): void {
  if (!isRecord(plan)) badInput('plan');
  checkOptString(plan.project_ref, 'plan.project_ref');
  checkOptString(plan.initiation_card_ref, 'plan.initiation_card_ref');
  checkOptString(plan.plc_stage_ref, 'plan.plc_stage_ref');
  checkOptString(plan.plc_gate_ref, 'plan.plc_gate_ref');
  checkOptString(plan.plan_owner_id, 'plan.plan_owner_id');
  checkOptString(plan.issue_escalation_owner_id, 'plan.issue_escalation_owner_id');
  if (plan.appetite_level !== undefined && plan.appetite_level !== null
      && !APPETITE_LEVEL_SET.has(plan.appetite_level)) badInput('plan.appetite_level');
  checkAmount(plan.max_exposure, 'plan.max_exposure', true);
  if (plan.max_critical_risks !== undefined && plan.max_critical_risks !== null
      && (!Number.isInteger(plan.max_critical_risks) || plan.max_critical_risks < 0)) {
    badInput('plan.max_critical_risks');
  }
  checkAmount(plan.reserve_remaining, 'plan.reserve_remaining');
  checkAmount(plan.exposure, 'plan.exposure');
  checkDate(plan.next_review_date, 'plan.next_review_date');
  if (!Array.isArray(plan.top_risks) || plan.top_risks.length > 200) badInput('plan.top_risks');
  for (const r of plan.top_risks) {
    if (!isRecord(r)) badInput('plan.top_risks[]');
    if (typeof r.ref !== 'string' || !r.ref.trim() || r.ref.length > 200) badInput('top_risk.ref');
    if (typeof r.title !== 'string' || !r.title.trim() || r.title.length > 500) badInput('top_risk.title');
    for (const k of ['probability', 'impact'] as const) {
      if (!Number.isInteger(r[k]) || (r[k] as number) < 1 || (r[k] as number) > 5) badInput(`top_risk.${k}`);
    }
    checkOptString(r.owner_id, 'top_risk.owner_id');
    checkOptString(r.response_strategy, 'top_risk.response_strategy');
    checkOptString(r.response_owner_id, 'top_risk.response_owner_id');
    checkDate(r.response_due_date, 'top_risk.response_due_date');
    if (r.probability_pct !== undefined
        && (typeof r.probability_pct !== 'number' || !Number.isFinite(r.probability_pct)
            || r.probability_pct < 0 || r.probability_pct > 100)) badInput('top_risk.probability_pct');
    if (r.impact_amount !== undefined) checkAmount(r.impact_amount, 'top_risk.impact_amount');
  }
}

/** Completeness verdict for the initiation Risk/Issue plan. Problems
 * block initiation approval; warnings never do. The dashboard row and
 * triggers are projections/contracts only — sending stays with the
 * centralized notifications unit. */
export function assessInitiationRiskPlan(
  plan: InitiationRiskPlan,
  settings?: Partial<InitiationRiskSettings>,
): { ready: boolean; problems: string[]; warnings: string[]; dashboard_row: Record<string, unknown>; triggers: InitiationTrigger[] } {
  validateInitiationPlan(plan);
  const cfg = effectiveInitiationRiskSettings({ ...INITIATION_RISK_SETTINGS_DEFAULTS, ...(settings ?? {}) });
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!cfg.enabled) problems.push('initiation_risk_disabled');
  if (!plan.project_ref?.trim()) problems.push('project_ref_required');
  if (!plan.initiation_card_ref?.trim()) problems.push('initiation_card_ref_required');
  if (cfg.plan_required) {
    if (!plan.plan_owner_id) problems.push('plan_owner_required');
    if (!plan.issue_escalation_owner_id) problems.push('issue_escalation_owner_required');
    if (!plan.appetite_level) problems.push('risk_appetite_required');
    if (plan.top_risks.length < cfg.min_top_risks) problems.push(`top_risks_below_minimum:${cfg.min_top_risks}`);
    if (!plan.next_review_date) problems.push('next_review_date_required');
  }
  let critical = 0;
  for (const r of plan.top_risks) {
    const band = plcRiskBand(r.probability, r.impact);
    if (band === 'critical') critical += 1;
    if (!r.owner_id) problems.push(`risk_owner_required:${r.ref}`);
    if (cfg.require_response_for_high && (band === 'high' || band === 'critical')) {
      if (!r.response_strategy) problems.push(`response_strategy_required:${r.ref}`);
      if (!r.response_owner_id) problems.push(`response_owner_required:${r.ref}`);
      if (!r.response_due_date) problems.push(`response_due_date_required:${r.ref}`);
    }
  }
  const appetite = appetiteCheck({
    exposure: plan.exposure,
    maxExposure: plan.max_exposure,
    criticalRisks: critical,
    maxCriticalRisks: plan.max_critical_risks,
    reserveRemaining: plan.reserve_remaining,
    risks: plan.top_risks.map((r) => ({
      probability_pct: r.probability_pct ?? r.probability * 20,
      impact_amount: r.impact_amount ?? 0,
    })),
  });
  if (!appetite.within_appetite) {
    (cfg.require_within_appetite ? problems : warnings).push('exposure_outside_appetite');
  }
  if (!appetite.reserve_adequate) warnings.push(`reserve_shortfall:${appetite.reserve_shortfall}`);
  const ready = problems.length === 0;
  const base = `initiation-risk:${plan.initiation_card_ref}`;
  const triggers: InitiationTrigger[] = [{
    kind: ready ? 'initiation_risk_plan_ready' : 'initiation_risk_plan_blocked',
    dedupe_key: `${base}:${ready ? 'ready' : 'blocked'}:${problems.join(',')}`,
    audit_event: ready ? 'pmo.risk.initiation.plan_ready' : 'pmo.risk.initiation.plan_blocked',
    notify: cfg.notify_on_blocked && !ready,
  }];
  if (plan.next_review_date) {
    triggers.push({
      kind: 'initiation_risk_review_due',
      dedupe_key: `${base}:review:${plan.next_review_date}`,
      audit_event: 'pmo.risk.initiation.review_due',
      notify: true,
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
      appetite_level: plan.appetite_level,
      within_appetite: appetite.within_appetite,
      critical_risks: critical,
      top_risks: plan.top_risks.length,
      plan_owner_id: plan.plan_owner_id,
      next_review_date: plan.next_review_date,
      blockers: problems,
    },
    triggers,
  };
}

/* --- Governed AI draft: plan or risk/issue record -------------------- */
export type InitiationRiskDraftStatus = 'draft' | 'in_review' | 'approved' | 'rejected' | 'undone';
export interface InitiationRiskAiDraft {
  status: InitiationRiskDraftStatus;
  official: false; // a draft is never the official record
  target_place: string; // where approval would write, e.g. pmo.risk.initiation_plan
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


/** Deterministic content fingerprint (stable key order) so the draft
 * idempotency key covers the proposed content: same content replays,
 * different content under the same target/version never collides. */
function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const row = v as Record<string, unknown>;
  return `{${Object.keys(row).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((k) => `${JSON.stringify(k)}:${stableStringify(row[k])}`).join(',')}}`;
}
function contentFingerprint(v: unknown): string {
  const text = stableStringify(v);
  let h1 = 0x811c9dc5; let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    h1 = Math.imul(h1 ^ text.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 + text.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function buildInitiationRiskAiDraft(input: {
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
  settings?: Partial<InitiationRiskSettings>;
}): InitiationRiskAiDraft {
  if (!isRecord(input) || !isRecord(input.current) || !isRecord(input.proposed)
      || !isRecord(input.sources)) badInput('draft');
  if (!Number.isInteger(input.base_version) || input.base_version < 0) badInput('draft.base_version');
  if (typeof input.proposed_by !== 'string' || !input.proposed_by.trim()) badInput('draft.proposed_by');
  for (const [k, v] of Object.entries(input.sources)) {
    if (typeof v !== 'string' || !v.trim() || v.length > 500) badInput(`draft.sources.${k}`);
  }
  for (const k of ['dependencies', 'evidence_refs'] as const) {
    const v = input[k];
    if (v !== undefined && (!Array.isArray(v) || v.length > 200
        || v.some((x) => typeof x !== 'string' || !x.trim() || x.length > 500))) badInput(`draft.${k}`);
  }
  if (input.relations !== undefined && (!isRecord(input.relations)
      || Object.values(input.relations).some((v) => !Array.isArray(v)
          || v.some((x) => typeof x !== 'string')))) badInput('draft.relations');
  if (input.dates !== undefined && (!isRecord(input.dates)
      || Object.values(input.dates).some((v) => v !== null && typeof v !== 'string'))) badInput('draft.dates');
  const cfg = effectiveInitiationRiskSettings({ ...INITIATION_RISK_SETTINGS_DEFAULTS, ...(input.settings ?? {}) });
  if (!cfg.ai_draft_enabled) throw new Error('ai_draft_disabled: an admin enables initiation risk AI drafts first');
  if (!input.target_place?.trim() || !input.target_ref?.trim()) throw new Error('draft_target_required');
  if (!input.initiation_card_ref?.trim() || !input.project_ref?.trim()) throw new Error('draft_relation_required');
  const diff = Object.keys(input.proposed)
    .filter((f) => JSON.stringify(input.current[f] ?? null) !== JSON.stringify(input.proposed[f] ?? null))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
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
    idempotency_key: `initiation-risk-draft:${input.initiation_card_ref}:${input.target_ref}:v${input.base_version}:${contentFingerprint({ current: input.current, proposed: input.proposed, sources: input.sources, owner_id: input.owner_id ?? null, dates: input.dates ?? {}, dependencies: input.dependencies ?? [], evidence_refs: input.evidence_refs ?? [], relations: input.relations ?? {}, attributes: input.attributes ?? {} })}`,
    audit_event: 'pmo.risk.initiation.ai_draft_created',
    proposed_by: input.proposed_by,
    reviewed_by: null,
    approved_by: null,
  };
}

/** Review/approve/reject with current-permission re-check. AI actors may
 * only propose; approval needs the approve permission and a human who is
 * not the proposer. No official use, commitment or sending before that. */
export function transitionInitiationRiskAiDraft(
  draft: InitiationRiskAiDraft,
  action: 'submit_review' | 'approve' | 'reject' | 'undo',
  actor: { id: string; kind: 'human' | 'ai'; permissions: readonly string[] },
  currentVersion: number,
): InitiationRiskAiDraft & { revert_patch?: Record<string, unknown> } {
  // current_version is mandatory (If-Match): a transition never runs
  // against an unnamed version of the record.
  if (!Number.isInteger(currentVersion) || currentVersion < 0) {
    throw new Error('current_version_required: pass the version the draft was read at');
  }
  const need = action === 'approve' || action === 'undo'
    ? INITIATION_RISK_PERMISSIONS.approve
    : INITIATION_RISK_PERMISSIONS.review;
  if (actor.kind === 'ai') throw new Error('ai_cannot_decide: AI drafts, a permitted human decides');
  if (!actor.permissions.includes(need)) throw new Error(`missing_current_permission:${need}`);
  if (action === 'submit_review') {
    if (actor.id !== draft.proposed_by) throw new Error('only_the_proposer_submits: the draft of another person is never submitted for them');
    if (draft.status !== 'draft') throw new Error(`draft_not_submittable:${draft.status}`);
    return { ...draft, status: 'in_review', audit_event: 'pmo.risk.initiation.ai_draft_in_review' };
  }
  if (action === 'approve') {
    if (draft.status !== 'in_review') throw new Error(`draft_not_approvable:${draft.status}`);
    if (actor.id === draft.proposed_by) throw new Error('approver_must_differ_from_proposer');
    if (currentVersion !== draft.base_version) {
      throw new Error('draft_stale: the record changed since the draft; re-draft on the current version');
    }
    if (!draft.owner_id) throw new Error('draft_owner_required');
    return { ...draft, status: 'approved', reviewed_by: actor.id, approved_by: actor.id, audit_event: 'pmo.risk.initiation.ai_draft_approved' };
  }
  if (action === 'reject') {
    if (actor.id === draft.proposed_by) throw new Error('rejecter_must_differ_from_proposer');
    if (draft.status !== 'in_review' && draft.status !== 'draft') throw new Error(`draft_not_rejectable:${draft.status}`);
    return { ...draft, status: 'rejected', reviewed_by: actor.id, audit_event: 'pmo.risk.initiation.ai_draft_rejected' };
  }
  if (actor.id === draft.proposed_by) throw new Error('undoer_must_differ_from_proposer');
  if (draft.status !== 'approved') throw new Error(`draft_not_undoable:${draft.status}`);
  const revert_patch: Record<string, unknown> = {};
  for (const d of draft.diff) revert_patch[d.field] = d.before;
  return { ...draft, status: 'undone', audit_event: 'pmo.risk.initiation.ai_draft_undone', revert_patch };
}

/** Gate for every official/commit/send use of a drafted plan or record. */
export function assertInitiationRiskDraftApproved(draft: InitiationRiskAiDraft): void {
  if (draft.status !== 'approved') {
    throw new Error(`draft_not_approved:${draft.status} — no official record, commitment or sending before approval`);
  }
}

/* --- Role authority (decisions 318-320) -------------------------------
 * One role model per project: Users Admin, Steering Board/Committee,
 * Executive/Sponsor, PMO (controlling), Project Manager, Senior User,
 * Senior Supplier, independent Assurance, engineers, Quality, Finance,
 * Acceptance, Operations and Contractor. PMO Controlling governs above
 * the PM, but never overrides the Sponsor/Board, independent Assurance
 * or independent Acceptance. The PM decides inside stage tolerances;
 * beyond tolerance escalates. Senior User owns benefits and user
 * acceptance; Senior Supplier owns feasibility, resources and supplier
 * quality; Assurance is independent of delivery. Settings name the
 * holders per project; this verdict is the one authority calculator. */
export type InitiationRiskRole =
  | 'users_admin' | 'steering_board' | 'executive_sponsor' | 'pmo_controlling'
  | 'project_manager' | 'senior_user' | 'senior_supplier' | 'assurance'
  | 'engineer' | 'quality' | 'finance' | 'acceptance' | 'operations'
  | 'contractor' | 'team_member';
export type InitiationRiskAction =
  | 'manage_users' | 'approve_initiation' | 'set_tolerance' | 'exceed_tolerance'
  | 'accept_benefits' | 'accept_deliverable' | 'assure' | 'assign_work_package'
  | 'commit_resource' | 'approve_quality' | 'close_ncr' | 'release_finance'
  | 'accept_operations' | 'deliver_work' | 'override_decision'
  | 'review_draft' | 'approve_draft' | 'waive_qualification';
export const INITIATION_RISK_ROLE_MATRIX: Record<InitiationRiskRole,
  { governance_rank: number; responsibilities: string[]; may: InitiationRiskAction[]; may_not: string[] }> = {
  users_admin: { governance_rank: 1, responsibilities: ['user accounts, membership and role assignment'], may: ['manage_users'], may_not: ['approve_initiation', 'accept_deliverable', 'assure'] },
  steering_board: { governance_rank: 100, responsibilities: ['project direction, gate and exception decisions'], may: ['approve_initiation', 'set_tolerance', 'exceed_tolerance', 'override_decision', 'approve_draft', 'waive_qualification'], may_not: ['assure_own_decision'] },
  executive_sponsor: { governance_rank: 95, responsibilities: ['business case, benefits ownership with Senior User, tolerance escalation'], may: ['approve_initiation', 'set_tolerance', 'exceed_tolerance', 'accept_benefits', 'approve_draft', 'waive_qualification'], may_not: ['assure_own_decision'] },
  pmo_controlling: { governance_rank: 80, responsibilities: ['controlling governance above the PM: standards, stage control, exception routing'], may: ['review_draft', 'approve_draft', 'assign_work_package', 'commit_resource'], may_not: ['override_sponsor_or_board', 'override_assurance', 'override_independent_acceptance', 'waive_qualification'] },
  project_manager: { governance_rank: 60, responsibilities: ['delivery inside stage tolerances, team and Work Packages'], may: ['assign_work_package', 'deliver_work', 'review_draft'], may_not: ['exceed_tolerance_without_escalation', 'accept_own_deliverable', 'assure_own_project'] },
  senior_user: { governance_rank: 85, responsibilities: ['benefits, user needs and user acceptance'], may: ['accept_benefits', 'accept_deliverable', 'review_draft', 'approve_draft'], may_not: ['commit_supplier_resources'] },
  senior_supplier: { governance_rank: 85, responsibilities: ['feasibility, resources and supplier quality'], may: ['commit_resource', 'approve_quality', 'review_draft', 'approve_draft'], may_not: ['accept_benefits', 'assure_own_supply'] },
  assurance: { governance_rank: 90, responsibilities: ['independent assurance of viability, quality and control'], may: ['assure', 'review_draft'], may_not: ['deliver_work', 'approve_own_assurance'] },
  engineer: { governance_rank: 40, responsibilities: ['technical delivery of assigned Work Packages'], may: ['deliver_work'], may_not: ['accept_own_work'] },
  quality: { governance_rank: 55, responsibilities: ['quality plan, inspection, NCR/CAPA effectiveness'], may: ['approve_quality', 'close_ncr', 'review_draft'], may_not: ['close_own_capa_without_independent_reviewer'] },
  finance: { governance_rank: 55, responsibilities: ['budget, reserve and financial release'], may: ['release_finance', 'review_draft'], may_not: ['accept_deliverable'] },
  acceptance: { governance_rank: 70, responsibilities: ['independent acceptance against criteria and evidence'], may: ['accept_deliverable', 'review_draft', 'approve_draft'], may_not: ['accept_own_work'] },
  operations: { governance_rank: 55, responsibilities: ['operational readiness and handover acceptance'], may: ['accept_operations', 'review_draft'], may_not: ['approve_initiation'] },
  contractor: { governance_rank: 30, responsibilities: ['contracted delivery and evidence'], may: ['deliver_work'], may_not: ['accept_own_work', 'close_own_ncr', 'approve_draft'] },
  team_member: { governance_rank: 35, responsibilities: ['assigned Work Package tasks'], may: ['deliver_work'], may_not: ['accept_own_work'] },
};
export function initiationRiskAuthority(input: {
  role: InitiationRiskRole; action: InitiationRiskAction;
  within_stage_tolerance?: boolean; actor_id?: string | null;
  owner_id?: string | null; proposer_id?: string | null;
}): { allowed: boolean; escalate_to: InitiationRiskRole | null; reason: string } {
  if (!isRecord(input)) badInput('authority');
  const no = (escalate_to: InitiationRiskRole | null, reason: string) => ({ allowed: false, escalate_to, reason });
  const yes = (reason: string) => ({ allowed: true, escalate_to: null, reason });
  if (input.action === 'override_decision' && input.role === 'pmo_controlling') {
    return no('executive_sponsor', 'PMO Controlling governs above the PM but never overrides Sponsor/Board, Assurance or independent Acceptance');
  }
  if ((input.action === 'accept_deliverable' || input.action === 'accept_benefits' || input.action === 'assure')
      && input.actor_id && input.owner_id && input.actor_id === input.owner_id) {
    return no('assurance', 'independent acceptance/assurance: the owner cannot accept or assure own work');
  }
  if (input.action === 'approve_draft' && input.actor_id && input.proposer_id && input.actor_id === input.proposer_id) {
    return no(null, 'draft approver must differ from the proposer; AI never approves');
  }
  if (input.role === 'project_manager' && input.within_stage_tolerance === false
      && ['assign_work_package', 'commit_resource', 'exceed_tolerance'].includes(input.action)) {
    return no('pmo_controlling', 'PM decides inside stage tolerances; beyond tolerance escalates to PMO Controlling, then Sponsor/Board');
  }
  const cell = INITIATION_RISK_ROLE_MATRIX[input.role];
  if (!cell) return no(null, `unknown role:${String(input.role)}`);
  const knownActions = new Set(Object.values(INITIATION_RISK_ROLE_MATRIX).flatMap((c) => c.may));
  if (!knownActions.has(input.action)) return no(null, `unknown action:${String(input.action)}`);
  if (cell.may.includes(input.action)) return yes(`${input.role} may ${input.action}`);
  const owner: Partial<Record<InitiationRiskAction, InitiationRiskRole>> = {
    manage_users: 'users_admin', approve_initiation: 'steering_board', set_tolerance: 'executive_sponsor',
    exceed_tolerance: 'steering_board', accept_benefits: 'senior_user', accept_deliverable: 'acceptance',
    assure: 'assurance', assign_work_package: 'project_manager', commit_resource: 'senior_supplier',
    approve_quality: 'quality', close_ncr: 'quality', release_finance: 'finance',
    accept_operations: 'operations', deliver_work: 'engineer', override_decision: 'steering_board',
    review_draft: 'pmo_controlling', approve_draft: 'executive_sponsor', waive_qualification: 'steering_board',
  };
  return no(owner[input.action] ?? null, `${input.role} may not ${input.action}; escalate to ${owner[input.action] ?? 'the accountable role'}`);
}
/** Role holders named per project in settings; missing accountable
 * roles block initiation approval, deputies only warn. */
export function assessInitiationRiskRoleHolders(
  holders: Partial<Record<InitiationRiskRole, string | null>>,
): { ready: boolean; problems: string[]; warnings: string[] } {
  if (!isRecord(holders)) badInput('role_holders');
  for (const [k, v] of Object.entries(holders)) {
    if (!(k in INITIATION_RISK_ROLE_MATRIX)) badInput(`role_holders.${k}`);
    checkOptString(v, `role_holders.${k}`);
  }
  const required: InitiationRiskRole[] = ['executive_sponsor', 'pmo_controlling', 'project_manager',
    'senior_user', 'senior_supplier', 'assurance', 'quality', 'finance', 'acceptance', 'operations'];
  const problems = required.filter((r) => !holders[r]?.trim()).map((r) => `role_holder_required:${r}`);
  const ids = required.map((r) => holders[r]).filter(Boolean) as string[];
  if (holders.assurance && (holders.assurance === holders.project_manager || holders.assurance === holders.pmo_controlling)) {
    problems.push('assurance_must_be_independent_of_delivery_and_pmo');
  }
  if (holders.acceptance && holders.acceptance === holders.project_manager) problems.push('acceptance_must_be_independent_of_pm');
  const warnings = ids.length !== new Set(ids).size ? ['one_person_holds_multiple_accountable_roles'] : [];
  return { ready: problems.length === 0, problems, warnings };
}

/* --- RAID: assumptions, constraints, external dependencies (INIT-04) - */
export interface InitiationRaidEntry {
  kind: 'risk' | 'issue' | 'assumption' | 'constraint' | 'dependency';
  ref: string; title: string; owner_id: string | null;
  review_date: string | null;
  status: 'open' | 'confirmed' | 'invalidated' | 'materialised' | 'closed';
  external?: boolean; confirmed?: boolean; due_date?: string | null;
  linked_ref?: string | null;
}
export function assessInitiationRaid(entries: InitiationRaidEntry[], todayIso: string,
  settings?: { require_confirmed_external_dependency?: boolean }): {
  ready: boolean; problems: string[]; warnings: string[]; triggers: InitiationTrigger[];
  dashboard_row: Record<string, unknown> } {
  if (!Array.isArray(entries) || entries.length > 500) badInput('raid');
  checkDate(todayIso, 'today');
  if (typeof todayIso !== 'string') badInput('today');
  for (const e of entries) {
    if (!isRecord(e) || !RAID_KINDS.has(e.kind) || !RAID_STATUSES.has(e.status)
        || typeof e.ref !== 'string' || !e.ref.trim() || e.ref.length > 200
        || typeof e.title !== 'string' || !e.title.trim() || e.title.length > 500) badInput('raid[]');
    checkOptString(e.owner_id, 'raid.owner_id');
    checkDate(e.review_date, 'raid.review_date');
    checkDate(e.due_date, 'raid.due_date');
    checkOptString(e.linked_ref, 'raid.linked_ref');
    if (e.external !== undefined && typeof e.external !== 'boolean') badInput('raid.external');
    if (e.confirmed !== undefined && typeof e.confirmed !== 'boolean') badInput('raid.confirmed');
  }
  const problems: string[] = []; const warnings: string[] = []; const triggers: InitiationTrigger[] = [];
  for (const e of entries) {
    if (!e.owner_id) problems.push(`raid_owner_required:${e.ref}`);
    if (!e.review_date) problems.push(`raid_review_date_required:${e.ref}`);
    else if (e.review_date < todayIso && e.status === 'open') warnings.push(`raid_review_overdue:${e.ref}`);
    if (e.kind === 'assumption' && e.status === 'invalidated') {
      problems.push(`assumption_invalidated:${e.ref}`);
      triggers.push({ kind: 'assumption_invalidated_escalate', dedupe_key: `raid:${e.ref}:invalidated`,
        audit_event: 'pmo.risk.initiation.assumption_invalidated', notify: true });
    }
    if (e.kind === 'risk' && e.status === 'materialised' && !e.linked_ref) {
      problems.push(`materialised_risk_without_issue_link:${e.ref}`);
    }
    if (e.kind === 'dependency' && e.external && settings?.require_confirmed_external_dependency !== false
        && !e.confirmed && e.status === 'open') {
      problems.push(`external_dependency_unconfirmed:${e.ref}`);
    }
    if (e.kind === 'dependency' && e.due_date && e.due_date < todayIso && e.status === 'open') {
      problems.push(`dependency_overdue:${e.ref}`);
      triggers.push({ kind: 'dependency_overdue_escalate', dedupe_key: `raid:${e.ref}:overdue:${e.due_date}`,
        audit_event: 'pmo.risk.initiation.dependency_overdue', notify: true });
    }
  }
  const by = (k: string) => entries.filter((e) => e.kind === k && e.status !== 'closed').length;
  return { ready: problems.length === 0, problems, warnings, triggers,
    dashboard_row: { surface: 'pmo_dashboard', risks: by('risk'), issues: by('issue'),
      assumptions: by('assumption'), constraints: by('constraint'), dependencies: by('dependency'),
      blockers: problems } };
}
