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
import { plcNotificationDecision } from './plc-notification-contract';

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
export const PMI_COMMUNICATIONS_DEFAULTS: PmiCommunicationsSettings = {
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
  kind: 'checkpoint' | 'exception' | 'highlight' | 'decision' | 'stage_gate' | 'engagement_review';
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
): { problems: string[]; messages: PlannedMessage[]; summary: Record<string, number> } {
  const problems: string[] = [];
  if (!cfg.enabled) problems.push('pmi_communications_disabled');
  if (event.kind === 'exception' && !(event.decision_ref ?? '').trim()) problems.push('decision_ref_required');
  if (!event.source_ref?.trim()) problems.push('source_ref_required');
  const template_code = `pmi_${event.kind}`;
  const messages: PlannedMessage[] = [];
  for (const s of stakeholders) {
    const quadrant = engagementQuadrant(s.influence, s.interest);
    const cadence = cfg.cadence_days[quadrant];
    const last = s.last_contact_at ? Date.parse(s.last_contact_at) : NaN;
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
  return { problems, messages, summary };
}
