/**
 * PMI/PRINCE2 communications & stakeholder engagement (topic 11, migration
 * 12112), with the notification side of exception/checkpoint reporting
 * (topic 9). A consumer of the one centralized notifications unit and of
 * the merged Connect/Ask surfaces: engagement quadrants mirror the merged
 * portfolio-insight rules (10947, influence/interest >= 4), delivery dedupe
 * is the PLC notification contract in this carrier, and sending goes
 * through NotificationCenterService.emit — never a second sender, never a
 * parallel stakeholder store. Stakeholders arrive by reference from their
 * owning register; this plan carries ids, not a copy of the truth.
 * Off by default; settings stored (`notifications.pmi_communications`).
 */
import { plcNotificationDecision, plcNotificationGrouping } from './plc-notification-contract';

export interface PmiCommunicationsSettings {
  enabled: boolean;
  channels: string[];
  /** Cadence per engagement quadrant, in days. */
  cadence_days: Record<EngagementQuadrant, number>;
  ack_required_quadrants: EngagementQuadrant[];
  escalation_sla_hours: number;
  quiet_hours_respected: boolean;
  fatigue_cap_per_day: number;
  connect_thread_enabled: boolean;
  ask_context_enabled: boolean;
  mobile_enabled: boolean;
}
export type EngagementQuadrant = 'manage_closely' | 'keep_satisfied' | 'keep_informed' | 'monitor';
const PMI_COMMUNICATIONS_DEFAULTS: PmiCommunicationsSettings = {
  enabled: false,
  channels: ['in_app'],
  cadence_days: { manage_closely: 7, keep_satisfied: 14, keep_informed: 14, monitor: 30 },
  ack_required_quadrants: ['manage_closely'],
  escalation_sla_hours: 48,
  quiet_hours_respected: true,
  fatigue_cap_per_day: 10,
  connect_thread_enabled: false,
  ask_context_enabled: false,
  mobile_enabled: false,
};
export function pmiCommunicationsSettings(raw: unknown): PmiCommunicationsSettings {
  const r = (raw ?? {}) as Partial<PmiCommunicationsSettings>;
  const cad = (r.cadence_days ?? {}) as Partial<Record<EngagementQuadrant, number>>;
  const days = (q: EngagementQuadrant) => {
    const v = cad[q];
    return typeof v === 'number' && Number.isFinite(v) ? Math.min(365, Math.max(1, Math.trunc(v))) : PMI_COMMUNICATIONS_DEFAULTS.cadence_days[q];
  };
  return {
    enabled: r.enabled === true,
    channels: Array.isArray(r.channels) && r.channels.length
      ? r.channels.filter((x): x is string => typeof x === 'string') : ['in_app'],
    cadence_days: {
      manage_closely: days('manage_closely'), keep_satisfied: days('keep_satisfied'),
      keep_informed: days('keep_informed'), monitor: days('monitor'),
    },
    ack_required_quadrants: Array.isArray(r.ack_required_quadrants)
      ? r.ack_required_quadrants.filter((x): x is EngagementQuadrant =>
          ['manage_closely', 'keep_satisfied', 'keep_informed', 'monitor'].includes(x as string))
      : [...PMI_COMMUNICATIONS_DEFAULTS.ack_required_quadrants],
    escalation_sla_hours: typeof r.escalation_sla_hours === 'number' && Number.isFinite(r.escalation_sla_hours)
      ? Math.min(720, Math.max(1, Math.trunc(r.escalation_sla_hours))) : 48,
    quiet_hours_respected: r.quiet_hours_respected !== false,
    fatigue_cap_per_day: typeof r.fatigue_cap_per_day === 'number' && Number.isFinite(r.fatigue_cap_per_day)
      ? Math.min(1000, Math.max(1, Math.trunc(r.fatigue_cap_per_day))) : 10,
    connect_thread_enabled: r.connect_thread_enabled === true,
    ask_context_enabled: r.ask_context_enabled === true,
    mobile_enabled: r.mobile_enabled === true,
  };
}

/** Same thresholds as the merged portfolio-insight engagement quadrant. */
export function engagementQuadrant(influence: number | null, interest: number | null): EngagementQuadrant {
  return (influence ?? 0) >= 4 && (interest ?? 0) >= 4 ? 'manage_closely'
    : (influence ?? 0) >= 4 ? 'keep_satisfied'
    : (interest ?? 0) >= 4 ? 'keep_informed' : 'monitor';
}

export interface StakeholderRef {
  /** Id in the owning register; a user id when the stakeholder is a user. */
  id: string;
  group: string;
  influence: number | null;
  interest: number | null;
  channels?: string[];
  language?: 'ar' | 'en';
  owner_id?: string;
  last_contact_at?: string | null;
  sent_today?: number;
}
export interface CommunicationEvent {
  root_event_id: string;
  kind: 'checkpoint' | 'exception' | 'highlight' | 'decision' | 'stage_gate' | 'engagement_review' | 'initiation';
  project_ref: string;
  period: string;
  /** Report dedupe key / decision reference the message points at. */
  source_ref: string;
  decision_ref?: string;
  critical?: boolean;
  /** Hours since the first send, for escalation. */
  elapsed_hours?: number;
  sent_keys?: string[];
  acknowledged_ids?: string[];
}
export interface PlannedMessage {
  stakeholder_id: string;
  group: string;
  quadrant: EngagementQuadrant;
  channel: string;
  template_code: string;
  decision: 'send' | 'duplicate_noop' | 'wait_sla' | 'defer_fatigue' | 'not_due' | 'disabled';
  dedupe_key: string;
  immediate: boolean;
  ack_required: boolean;
  acknowledged: boolean;
  due: boolean;
  next_due_at: string | null;
  connect_thread: boolean;
  ask_context_ref: string | null;
  mobile: boolean;
  language: 'ar' | 'en';
}

/**
 * Plan one communication event for a stakeholder set. Duplicate root events
 * never message twice (PLC dedupe contract); an escalation is a new root
 * event only after its SLA; non-critical messages respect the fatigue cap;
 * a stakeholder inside their quadrant cadence is not due unless the event
 * is critical or an exception/decision. An exception message without a
 * decision reference is refused for every stakeholder.
 */
export function planCommunications(
  cfg: PmiCommunicationsSettings,
  event: CommunicationEvent,
  stakeholders: StakeholderRef[],
  now: Date,
): { problems: string[]; messages: PlannedMessage[]; summary: Record<string, number>;
  grouping: { immediate: { recipientId: string; templateCode: string; critical: boolean; channel: string; dedupe_key: string }[]; groups: Record<string, number> } } {
  const problems: string[] = [];
  if (!cfg.enabled) problems.push('pmi_communications_disabled');
  if (event.kind === 'exception' && !(event.decision_ref ?? '').trim()) problems.push('decision_ref_required');
  if (!event.source_ref?.trim()) problems.push('source_ref_required');
  const template_code = `pmi_${event.kind}`;
  const messages: PlannedMessage[] = [];
  for (const s of stakeholders) {
    const quadrant = engagementQuadrant(s.influence, s.interest);
    const cadence = cfg.cadence_days[quadrant];
    const last = s.last_contact_at ? Date.parse(s.last_contact_at) : Number.NaN;
    const nextDue = Number.isFinite(last) ? new Date(last + cadence * 86_400_000) : null;
    const urgentKind = event.critical === true || event.kind === 'exception' || event.kind === 'decision';
    const due = urgentKind || !nextDue || nextDue.getTime() <= now.getTime();
    const channels = (s.channels?.length ? s.channels : cfg.channels).filter((c) => cfg.channels.includes(c));
    for (const channel of channels.length ? channels : cfg.channels.slice(0, 1)) {
      const decided = plcNotificationDecision({
        recipientId: s.id, rootEventId: event.root_event_id, channel, templateCode: template_code,
        sentKeys: event.sent_keys ?? [],
        kind: (event.elapsed_hours ?? 0) > 0 ? 'escalation' : 'entry',
        slaElapsed: (event.elapsed_hours ?? 0) >= cfg.escalation_sla_hours,
        critical: event.critical,
      });
      let decision: PlannedMessage['decision'] = decided.decision;
      if (!cfg.enabled || problems.includes('decision_ref_required') || problems.includes('source_ref_required')) decision = 'disabled';
      else if (decision === 'send' && !due) decision = 'not_due';
      else if (decision === 'send' && !event.critical && (s.sent_today ?? 0) >= cfg.fatigue_cap_per_day) decision = 'defer_fatigue';
      messages.push({
        stakeholder_id: s.id, group: s.group, quadrant, channel, template_code,
        decision, dedupe_key: decided.dedupeKey, immediate: decided.immediate,
        ack_required: cfg.ack_required_quadrants.includes(quadrant),
        acknowledged: (event.acknowledged_ids ?? []).includes(s.id),
        due, next_due_at: nextDue?.toISOString() ?? null,
        connect_thread: cfg.connect_thread_enabled,
        ask_context_ref: cfg.ask_context_enabled ? `${event.project_ref}:${event.source_ref}` : null,
        mobile: cfg.mobile_enabled,
        language: s.language ?? 'ar',
      });
    }
  }
  const summary: Record<string, number> = {};
  for (const m of messages) summary[m.decision] = (summary[m.decision] ?? 0) + 1;
  // Noise control (PLC-097/104): critical sends stay immediate, the rest
  // group by recipient+template for the sender.
  const grouping = plcNotificationGrouping(messages
    .filter((m) => m.decision === 'send')
    .map((m) => ({ recipientId: m.stakeholder_id, templateCode: m.template_code,
      critical: m.immediate, channel: m.channel, dedupe_key: m.dedupe_key })));
  return { problems, messages, summary,
    grouping: { immediate: grouping.immediate,
      groups: Object.fromEntries(Object.entries(grouping.groups)
        .map(([k, v]) => [k, v.length])) } };
}

/**
 * Role governance (decisions 318-320) for communications/notifications:
 * audiences are project roles — Users Admin, committee chair/members,
 * Executive/Sponsor (several allowed, one lead accountable + deputy), PMO,
 * PM, engineers, quality, finance, acceptance, operations, contractor.
 * Escalation goes to the lead Sponsor (deputy when the lead is away) and
 * the committee chair; PMO Controlling receives governance oversight, not
 * daily delivery traffic, and never bypasses Sponsor/Board or independent
 * acceptance; Directive PMO routing exists only when an Admin activates
 * it. Board Executive alone owns Business Case notices, Senior User owns
 * benefits/acceptance notices, Senior Supplier feasibility/resources/
 * quality notices, and the PM acts inside stage tolerance.
 */
export const COMMUNICATION_ROLES = [
  'users_admin', 'committee_chair', 'committee_member', 'executive_sponsor',
  'board_executive', 'senior_user', 'senior_supplier', 'pmo', 'pm',
  'engineer', 'quality', 'finance', 'acceptance', 'operations', 'contractor',
] as const;
export type CommunicationRole = (typeof COMMUNICATION_ROLES)[number];

export interface RoleAudience {
  role: CommunicationRole;
  user_ids: string[];
  lead_user_id?: string | null;
  deputy_user_id?: string | null;
  lead_available?: boolean;
}

export function roleAudienceProblems(audiences: RoleAudience[]): string[] {
  const problems: string[] = [];
  const byRole = new Map(audiences.map((a) => [a.role, a]));
  for (const role of COMMUNICATION_ROLES) {
    if (!byRole.get(role)?.user_ids.length) problems.push(`role_unassigned:${role}`);
  }
  if ((byRole.get('board_executive')?.user_ids.length ?? 0) > 1) {
    problems.push('board_executive_must_be_single');
  }
  const sponsor = byRole.get('executive_sponsor');
  if (sponsor?.user_ids.length) {
    if (!sponsor.lead_user_id || !sponsor.user_ids.includes(sponsor.lead_user_id)) {
      problems.push('sponsor_lead_required');
    }
    if (!sponsor.deputy_user_id || !sponsor.user_ids.includes(sponsor.deputy_user_id)
      || sponsor.deputy_user_id === sponsor.lead_user_id) {
      problems.push('sponsor_deputy_required');
    }
  }
  return problems;
}

export type RoleNoticeKind =
  | 'business_case' | 'benefits_acceptance' | 'feasibility_resources_quality'
  | 'stage_delivery' | 'governance_oversight' | 'escalation' | 'general';

/** Resolve the accountable recipients for one notice kind. Returns user ids
 *  by reference only; sending stays with the centralized unit. */
export function roleNoticeRecipients(i: {
  kind: RoleNoticeKind;
  audiences: RoleAudience[];
  within_stage_tolerance?: boolean;
  pmo_mode?: 'controlling' | 'directive';
  directive_activated_by_admin?: boolean;
}): { recipients: string[]; accountable_role: CommunicationRole | null; problems: string[] } {
  const byRole = new Map(i.audiences.map((a) => [a.role, a]));
  const ids = (r: CommunicationRole) => byRole.get(r)?.user_ids ?? [];
  const sponsor = byRole.get('executive_sponsor');
  const sponsorAccountable = sponsor
    ? [sponsor.lead_available === false && sponsor.deputy_user_id
        ? sponsor.deputy_user_id : sponsor.lead_user_id].filter((x): x is string => Boolean(x))
    : [];
  const problems: string[] = [];
  switch (i.kind) {
    case 'business_case':
      return { recipients: ids('board_executive'), accountable_role: 'board_executive', problems };
    case 'benefits_acceptance':
      return { recipients: [...new Set([...ids('senior_user'), ...ids('acceptance')])],
        accountable_role: 'senior_user', problems };
    case 'feasibility_resources_quality':
      return { recipients: [...new Set([...ids('senior_supplier'), ...ids('quality')])],
        accountable_role: 'senior_supplier', problems };
    case 'stage_delivery': {
      if (i.within_stage_tolerance !== true) problems.push('outside_stage_tolerance_escalates');
      const directive = i.pmo_mode === 'directive' && i.directive_activated_by_admin === true;
      if (i.pmo_mode === 'directive' && !directive) problems.push('pmo_directive_requires_admin_activation');
      return { recipients: directive ? [...new Set([...ids('pm'), ...ids('pmo')])] : ids('pm'),
        accountable_role: 'pm', problems };
    }
    case 'governance_oversight':
      return { recipients: [...new Set([...ids('pmo'), ...ids('committee_chair'), ...sponsorAccountable])],
        accountable_role: 'pmo', problems };
    case 'escalation':
      return { recipients: [...new Set([...sponsorAccountable, ...ids('committee_chair'), ...ids('board_executive')])],
        accountable_role: 'executive_sponsor', problems };
    case 'general':
      return { recipients: [...new Set(i.audiences.flatMap((a) => a.user_ids))],
        accountable_role: null, problems };
  }
}
