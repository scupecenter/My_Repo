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
import {
  assertInitiationDraftApproved, buildInitiationAiDraft,
  effectiveInitiationSettings, initiationPlanVerdict,
  transitionInitiationAiDraft, validateInitiationSettings,
  type InitiationAiDraft, type InitiationDraftConfig,
  type InitiationDraftInput, type InitiationDraftStatus,
  type InitiationTrigger as CoreInitiationTrigger,
} from '../common/initiation';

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
export function validateInitiationCommunicationsSettings(patch: unknown): string[] {
  return validateInitiationSettings(INITIATION_COMMUNICATIONS_SETTINGS_DEFAULTS, patch);
}
export function effectiveInitiationCommunicationsSettings(stored: unknown): InitiationCommunicationsSettings {
  return effectiveInitiationSettings(INITIATION_COMMUNICATIONS_SETTINGS_DEFAULTS, stored, (out) => {
    out.min_stakeholders = Math.min(1000, Math.max(0, Math.trunc(out.min_stakeholders)));
  });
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

export interface InitiationTrigger extends CoreInitiationTrigger {
  /** One event, one trigger, one message template, one audit event and
   * one idempotency key per trigger — never a duplicate notice. */
  idempotency_key: string;
  message_template: string;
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
  const base = `initiation-communications:${plan.initiation_card_ref}`;
  const extraTriggers: InitiationTrigger[] = plan.events.map((ev) => {
    const key = `${base}:event:${ev}`;
    return {
      kind: `initiation_event_declared:${ev}`,
      dedupe_key: key,
      idempotency_key: key,
      message_template: `initiation_${ev}`,
      audit_event: 'notifications.initiation.event_declared',
      notify: false,
      recipients: [],
    };
  });
  return initiationPlanVerdict<InitiationTrigger>({
    plan, problems, warnings,
    notifyOnBlocked: cfg.notify_on_blocked,
    base: 'initiation-communications',
    kindPrefix: 'initiation_communications_plan',
    auditPrefix: 'notifications.initiation',
    extraTriggers,
    messageRecipients: escalation,
    dashboardFields: {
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
    },
  });
}

/* --- Governed AI draft: plan or stakeholder-notification record ------ */
type InitiationCommunicationsDraftStatus = InitiationDraftStatus;
export type InitiationCommunicationsAiDraft = InitiationAiDraft;

const DRAFT_CFG: InitiationDraftConfig = {
  permissions: INITIATION_COMMUNICATIONS_PERMISSIONS,
  auditPrefix: 'notifications.initiation',
  idempotencyPrefix: 'initiation-communications-draft',
  disabledMessage: 'ai_draft_disabled: an admin enables initiation communications AI drafts first',
  assertMessage: 'no official plan, commitment or sending before approval',
  requireEvidence: true, validateDates: true, attributeSources: true,
  hashIdempotency: true, reviewerDiffers: true, approverDiffersFromReviewer: true,
};

export function buildInitiationCommunicationsAiDraft(
  input: InitiationDraftInput & { settings?: Partial<InitiationCommunicationsSettings> },
): InitiationCommunicationsAiDraft {
  const cfg = effectiveInitiationCommunicationsSettings({ ...INITIATION_COMMUNICATIONS_SETTINGS_DEFAULTS, ...(input.settings ?? {}) });
  return buildInitiationAiDraft(DRAFT_CFG, cfg.ai_draft_enabled, input);
}

/** Review/approve/reject/undo with current-permission re-check (one owner
 * in common/initiation). AI actors may only propose; no official use,
 * commitment or sending before a permitted human approves. */
export function transitionInitiationCommunicationsAiDraft(
  draft: InitiationCommunicationsAiDraft,
  action: 'submit_review' | 'approve' | 'reject' | 'undo',
  actor: { id: string; kind: 'human' | 'ai'; permissions: readonly string[] },
  currentVersion?: number,
): InitiationCommunicationsAiDraft & { revert_patch?: Record<string, unknown> } {
  return transitionInitiationAiDraft(DRAFT_CFG, draft, action, actor, currentVersion);
}

/** Gate for every official/commitment/send use of a drafted plan/record. */
export function assertInitiationCommunicationsDraftApproved(draft: InitiationCommunicationsAiDraft): void {
  assertInitiationDraftApproved(DRAFT_CFG, draft);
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
