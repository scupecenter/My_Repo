/**
 * Project-initiation Communications/Stakeholder plan (Ahmed,
 * 2026-12-14): the initiation slice of this carrier. The centralized
 * notifications unit, the type x channel matrix, PMI communications
 * planning (quadrants, cadence, ack, fatigue, escalation, PLC dedupe)
 * and every transport already live here; this module adds only what
 * initiation needs and nothing parallel: whether the communications
 * plan on the initiation card is complete enough to approve
 * (stakeholders by reference with owners, channels inside the stored
 * settings, cadence/ack/escalation declared, initiation events named),
 * how it projects to PMO/Dashboard and PLC gates, which automation
 * triggers it emits, and the governed AI-draft lifecycle for drafting
 * the plan or a stakeholder-notification record. Planning stays dry in
 * planCommunications — one planner, no second sender. An AI draft is
 * never official, never a commitment and never sent before a permitted
 * human approves it; dispatch planning refuses an unapproved draft.
 */
import {
  engagementQuadrant,
  planCommunications,
  pmiCommunicationsSettings,
  roleAudienceProblems,
  roleNoticeRecipients,
  type CommunicationEvent,
  type PmiCommunicationsSettings,
  type RoleAudience,
  type StakeholderRef,
} from './pmi-communications.rules';

export const INITIATION_COMMUNICATIONS_PERMISSIONS = {
  view: 'notifications.initiation.view',
  edit: 'notifications.initiation.edit',
  review: 'notifications.initiation.review',
  approve: 'notifications.initiation.approve',
  settings: 'admin.settings',
} as const;

export interface InitiationCommunicationsSettings {
  enabled: boolean;
  plan_required: boolean;
  min_stakeholders: number;
  require_stakeholder_owner: boolean;
  require_manage_closely_ack: boolean;
  ai_draft_enabled: boolean;
  notify_on_blocked: boolean;
}
const INITIATION_COMMUNICATIONS_SETTINGS_DEFAULTS: InitiationCommunicationsSettings = {
  enabled: true,
  plan_required: true,
  min_stakeholders: 1,
  require_stakeholder_owner: true,
  require_manage_closely_ack: true,
  ai_draft_enabled: false,
  notify_on_blocked: true,
};
/** Unknown or wrongly-typed keys refuse; empty list = valid patch. */
export function validateInitiationCommunicationsSettings(patch: unknown): string[] {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return ['settings_object_required'];
  const bad: string[] = [];
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (!(k in INITIATION_COMMUNICATIONS_SETTINGS_DEFAULTS)) bad.push(k);
    else if (typeof v !== typeof INITIATION_COMMUNICATIONS_SETTINGS_DEFAULTS[k as keyof InitiationCommunicationsSettings]) bad.push(k);
  }
  return bad;
}
export function effectiveInitiationCommunicationsSettings(stored: unknown): InitiationCommunicationsSettings {
  const out = { ...INITIATION_COMMUNICATIONS_SETTINGS_DEFAULTS };
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const k of Object.keys(out) as (keyof InitiationCommunicationsSettings)[]) {
      const v = (stored as Record<string, unknown>)[k];
      if (typeof v === typeof out[k]) (out as Record<string, unknown>)[k] = v;
    }
  }
  out.min_stakeholders = Math.min(1000, Math.max(0, Math.trunc(out.min_stakeholders)));
  return out;
}

export const INITIATION_COMMUNICATION_EVENTS = [
  'initiation_submitted',
  'initiation_approved',
  'initiation_rejected',
  'stage_gate_decision',
  'checkpoint',
  'exception',
  'decision',
  'engagement_review',
] as const;
type InitiationCommunicationEventKind = (typeof INITIATION_COMMUNICATION_EVENTS)[number];

export interface InitiationCommunicationsPlan {
  project_ref: string;
  initiation_card_ref: string;
  plc_stage_ref: string | null;
  plc_gate_ref: string | null;
  plan_owner_id: string | null;
  /** Stakeholders by reference from their owning register — ids and
   * engagement inputs only, never a copy of the stakeholder truth. */
  stakeholders: StakeholderRef[];
  /** Channels the plan will use; each must be enabled in the stored
   * notifications.pmi_communications settings. */
  channels: string[];
  events: InitiationCommunicationEventKind[];
  /** Project role audiences (318-320) by reference; when present every
   * role must be assigned, Board Executive single, Sponsor lead+deputy. */
  audiences?: RoleAudience[];
  pmo_mode?: 'controlling' | 'directive';
  directive_activated_by_admin?: boolean;
}

export interface InitiationTrigger {
  kind: string;
  dedupe_key: string;
  /** One event, one trigger, one message template, one audit event and
   * one idempotency key per trigger — never a duplicate notice. */
  idempotency_key: string;
  message_template: string;
  audit_event: string;
  notify: boolean;
  recipients: string[];
}

/** Completeness verdict for the initiation Communications plan.
 * Problems block initiation approval; warnings never do. The dashboard
 * row and triggers are projections/contracts only — actual sending
 * stays with the centralized notifications unit and its transports. */
export function assessInitiationCommunicationsPlan(
  plan: InitiationCommunicationsPlan,
  settings?: Partial<InitiationCommunicationsSettings>,
  pmi?: Partial<PmiCommunicationsSettings>,
): { ready: boolean; problems: string[]; warnings: string[]; dashboard_row: Record<string, unknown>; triggers: InitiationTrigger[] } {
  const cfg = effectiveInitiationCommunicationsSettings({
    ...INITIATION_COMMUNICATIONS_SETTINGS_DEFAULTS, ...(settings ?? {}),
  });
  const pmiCfg = pmiCommunicationsSettings({ ...pmiCommunicationsSettings(undefined), ...(pmi ?? {}) });
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!cfg.enabled) problems.push('initiation_communications_disabled');
  if (!pmiCfg.enabled) problems.push('pmi_communications_disabled');
  if (!plan.project_ref?.trim()) problems.push('project_ref_required');
  if (!plan.initiation_card_ref?.trim()) problems.push('initiation_card_ref_required');
  if (cfg.plan_required) {
    if (!plan.plan_owner_id) problems.push('plan_owner_required');
    if (plan.stakeholders.length < cfg.min_stakeholders) {
      problems.push(`stakeholders_below_minimum:${cfg.min_stakeholders}`);
    }
    if (!plan.channels.length) problems.push('channels_required');
    if (!plan.events.length) problems.push('events_required');
  }
  for (const ch of plan.channels) {
    if (!pmiCfg.channels.includes(ch)) problems.push(`channel_not_enabled_in_settings:${ch}`);
  }
  const dup = (xs: string[], code: string) => {
    const seen = new Set<string>();
    for (const x of xs) { if (seen.has(x)) problems.push(`${code}:${x}`); seen.add(x); }
  };
  dup(plan.channels, 'channel_duplicate');
  dup(plan.events, 'event_duplicate');
  dup(plan.stakeholders.map((s) => s.id), 'stakeholder_duplicate');
  if (plan.audiences) problems.push(...roleAudienceProblems(plan.audiences));
  if (plan.pmo_mode === 'directive' && plan.directive_activated_by_admin !== true) {
    problems.push('pmo_directive_requires_admin_activation');
  }
  const escalation = plan.audiences
    ? roleNoticeRecipients({ kind: 'escalation', audiences: plan.audiences }).recipients : [];
  const quadrants: Record<string, number> = {};
  for (const s of plan.stakeholders) {
    const q = engagementQuadrant(s.influence, s.interest);
    quadrants[q] = (quadrants[q] ?? 0) + 1;
    if (cfg.require_stakeholder_owner && !s.owner_id) problems.push(`stakeholder_owner_required:${s.id}`);
    for (const [k, v] of [['influence', s.influence], ['interest', s.interest]] as const) {
      if (v !== null && !(v >= 0 && v <= 5)) problems.push(`stakeholder_${k}_out_of_range:${s.id}`);
    }
    for (const ch of s.channels ?? []) {
      if (!pmiCfg.channels.includes(ch)) problems.push(`stakeholder_channel_not_enabled:${s.id}:${ch}`);
      if (!plan.channels.includes(ch)) problems.push(`stakeholder_channel_not_in_plan:${s.id}:${ch}`);
    }
  }
  if (
    cfg.require_manage_closely_ack &&
    (quadrants['manage_closely'] ?? 0) > 0 &&
    !pmiCfg.ack_required_quadrants.includes('manage_closely')
  ) problems.push('manage_closely_ack_required_in_settings');
  if (cfg.plan_required && !plan.events.includes('initiation_approved')) problems.push('initiation_approved_event_required');
  if (cfg.plan_required && !plan.events.includes('initiation_submitted')) warnings.push('initiation_submitted_event_not_declared');
  if (plan.events.includes('exception') && !pmiCfg.enabled) warnings.push('exception_event_without_dispatch');
  const ready = problems.length === 0;
  const base = `initiation-communications:${plan.initiation_card_ref}`;
  const readyKey = `${base}:${ready ? 'ready' : 'blocked'}`;
  const triggers: InitiationTrigger[] = [{
    kind: ready ? 'initiation_communications_plan_ready' : 'initiation_communications_plan_blocked',
    dedupe_key: readyKey,
    idempotency_key: readyKey,
    message_template: ready ? 'initiation_communications_plan_ready' : 'initiation_communications_plan_blocked',
    audit_event: ready ? 'notifications.initiation.plan_ready' : 'notifications.initiation.plan_blocked',
    notify: cfg.notify_on_blocked && !ready,
    recipients: ready ? [] : escalation,
  }];
  for (const ev of plan.events) {
    const key = `${base}:event:${ev}`;
    triggers.push({
      kind: `initiation_event_declared:${ev}`,
      dedupe_key: key,
      idempotency_key: key,
      message_template: `initiation_${ev}`,
      audit_event: 'notifications.initiation.event_declared',
      notify: false,
      recipients: [],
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
      stakeholders: plan.stakeholders.length,
      quadrants,
      channels: plan.channels,
      events: plan.events,
      cadence_days: pmiCfg.cadence_days,
      escalation_sla_hours: pmiCfg.escalation_sla_hours,
      quiet_hours_respected: pmiCfg.quiet_hours_respected,
      fatigue_cap_per_day: pmiCfg.fatigue_cap_per_day,
      plan_owner_id: plan.plan_owner_id,
      escalation_recipients: escalation,
      blockers: problems,
    },
    triggers,
  };
}

/* --- Governed AI draft: plan or stakeholder-notification record ------ */
type InitiationCommunicationsDraftStatus = 'draft' | 'in_review' | 'approved' | 'rejected' | 'undone';
export interface InitiationCommunicationsAiDraft {
  status: InitiationCommunicationsDraftStatus;
  official: false; // a draft is never the official plan and never sent
  target_place: string; // where approval would write, e.g. notifications.initiation_plan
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

export function buildInitiationCommunicationsAiDraft(input: {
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
  settings?: Partial<InitiationCommunicationsSettings>;
}): InitiationCommunicationsAiDraft {
  const cfg = effectiveInitiationCommunicationsSettings({
    ...INITIATION_COMMUNICATIONS_SETTINGS_DEFAULTS, ...(input.settings ?? {}),
  });
  if (!cfg.ai_draft_enabled) throw new Error('ai_draft_disabled: an admin enables initiation communications AI drafts first');
  if (!input.target_place?.trim() || !input.target_ref?.trim()) throw new Error('draft_target_required');
  if (!input.initiation_card_ref?.trim() || !input.project_ref?.trim()) throw new Error('draft_relation_required');
  if (!(input.evidence_refs ?? []).some((e) => e?.trim())) throw new Error('draft_evidence_required');
  for (const [k, v] of Object.entries(input.dates ?? {})) {
    if (v !== null && Number.isNaN(Date.parse(v))) throw new Error(`draft_date_invalid:${k}`);
  }
  for (const k of Object.keys(input.attributes ?? {})) {
    if (!input.sources[k]?.trim() && !input.sources[`attributes.${k}`]?.trim()) {
      throw new Error(`draft_source_required:attributes.${k}`);
    }
  }
  const diff = Object.keys(input.proposed)
    .filter((f) => JSON.stringify(input.current[f] ?? null) !== JSON.stringify(input.proposed[f] ?? null))
    .sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))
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
    idempotency_key: `initiation-communications-draft:${input.initiation_card_ref}:${input.target_ref}:v${input.base_version}:${[...JSON.stringify(diff)].reduce((h, c) => ((h * 31 + c.charCodeAt(0)) >>> 0), 7).toString(16)}`,
    audit_event: 'notifications.initiation.ai_draft_created',
    proposed_by: input.proposed_by,
    reviewed_by: null,
    approved_by: null,
  };
}

/** Review/approve/reject/undo with current-permission re-check. AI
 * actors may only propose; approval needs the approve permission and a
 * human who is not the proposer. No official use, commitment or
 * sending before that. */
export function transitionInitiationCommunicationsAiDraft(
  draft: InitiationCommunicationsAiDraft,
  action: 'submit_review' | 'approve' | 'reject' | 'undo',
  actor: { id: string; kind: 'human' | 'ai'; permissions: readonly string[] },
  currentVersion?: number,
): InitiationCommunicationsAiDraft & { revert_patch?: Record<string, unknown> } {
  const need = action === 'approve' || action === 'undo'
    ? INITIATION_COMMUNICATIONS_PERMISSIONS.approve
    : INITIATION_COMMUNICATIONS_PERMISSIONS.review;
  if (actor.kind === 'ai') throw new Error('ai_cannot_decide: AI drafts, a permitted human decides');
  if (!actor.permissions.includes(need)) throw new Error(`missing_current_permission:${need}`);
  if (action === 'submit_review') {
    if (draft.status !== 'draft') throw new Error(`draft_not_submittable:${draft.status}`);
    if (actor.id === draft.proposed_by) throw new Error('reviewer_must_differ_from_proposer');
    return { ...draft, status: 'in_review', reviewed_by: actor.id, audit_event: 'notifications.initiation.ai_draft_in_review' };
  }
  if (action === 'approve') {
    if (draft.status !== 'in_review') throw new Error(`draft_not_approvable:${draft.status}`);
    if (actor.id === draft.proposed_by) throw new Error('approver_must_differ_from_proposer');
    if (draft.reviewed_by && actor.id === draft.reviewed_by) throw new Error('approver_must_differ_from_reviewer');
    if (currentVersion !== undefined && currentVersion !== draft.base_version) {
      throw new Error('draft_stale: the record changed since the draft; re-draft on the current version');
    }
    if (!draft.owner_id) throw new Error('draft_owner_required');
    return { ...draft, status: 'approved', reviewed_by: actor.id, approved_by: actor.id, audit_event: 'notifications.initiation.ai_draft_approved' };
  }
  if (action === 'reject') {
    if (draft.status !== 'in_review' && draft.status !== 'draft') throw new Error(`draft_not_rejectable:${draft.status}`);
    return { ...draft, status: 'rejected', reviewed_by: actor.id, audit_event: 'notifications.initiation.ai_draft_rejected' };
  }
  if (draft.status !== 'approved') throw new Error(`draft_not_undoable:${draft.status}`);
  const revert_patch: Record<string, unknown> = {};
  for (const d of draft.diff) revert_patch[d.field] = d.before;
  return { ...draft, status: 'undone', audit_event: 'notifications.initiation.ai_draft_undone', revert_patch };
}

/** Gate for every official/commitment/send use of a drafted plan/record. */
export function assertInitiationCommunicationsDraftApproved(draft: InitiationCommunicationsAiDraft): void {
  if (draft.status !== 'approved') {
    throw new Error(`draft_not_approved:${draft.status} — no official plan, commitment or sending before approval`);
  }
}

/** Dry dispatch planning for an initiation event. Refuses outright
 * until the drafted plan/record is approved, then delegates to the one
 * PMI planner (dedupe, cadence, fatigue, ack, escalation) — this
 * module never sends. */
export function planInitiationDispatch(
  draft: InitiationCommunicationsAiDraft,
  pmi: Partial<PmiCommunicationsSettings>,
  event: CommunicationEvent,
  stakeholders: StakeholderRef[],
  now: Date,
) {
  assertInitiationCommunicationsDraftApproved(draft);
  if (event.project_ref !== draft.project_ref) {
    throw new Error('dispatch_project_mismatch: the event belongs to another project than the approved draft');
  }
  return planCommunications(
    pmiCommunicationsSettings({ ...pmiCommunicationsSettings(undefined), ...pmi }),
    event,
    stakeholders,
    now,
  );
}
