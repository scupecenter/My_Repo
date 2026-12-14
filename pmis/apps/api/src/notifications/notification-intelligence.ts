/**
 * Notification intelligence (migration 11730): the residual layer over the one
 * centralized notifications unit. It never sends, suppresses or rewrites a
 * notification; it scores and explains the caller's own inbox so the urgent
 * surfaces first, collapses exact repeats into one explained group, and
 * reports when the per-user fatigue cap is reached so the digest/quiet rules
 * (which own delivery) have a named signal. Urgent and escalation kinds
 * always score at the top and are never collapsed away or capped.
 * Everything is OFF by default (`enabled: false`); while off the state door
 * answers the settings only and no scoring is applied anywhere.
 *
 * Residual completion (migration 12086): priority also weighs the recipient
 * role and the linked task deadline, the fatigue cap can be set per role, a
 * smart send-time suggestion keeps non-urgent delivery out of the quiet
 * hours (a suggestion only: delivery still belongs to the quiet/digest
 * layers and nothing is suppressed), and an offline conflict resolution is
 * planned here field by field (mine/theirs/merge, attachments keep both,
 * server-version guard, no silent overwrite) so the service can audit it and
 * notify the record owner through the one centralized unit.
 */
export interface NotificationIntelligenceSettings {
  enabled: boolean;
  /** Unread notifications per user per day above which fatigue is reported. */
  fatigue_cap_per_day: number;
  /** Exact repeats (same kind + title + link) inside this window collapse. */
  collapse_window_minutes: number;
  /** Score at or above which a notification is named urgent in the explain. */
  urgent_score_floor: number;
  /** Kinds an admin weights up; every other kind uses the base weight. */
  kind_weights: Record<string, number>;
  /** Extra score by recipient role (admin/member or an admin-named role). */
  role_weights: Record<string, number>;
  /** A deadline inside this many hours (or overdue) earns the boost. */
  deadline_window_hours: number;
  deadline_boost: number;
  /** Per-role fatigue cap override; roles not named use fatigue_cap_per_day. */
  fatigue_cap_by_role: Record<string, number>;
  /** Smart send-time suggestion inside the quiet rules; never suppresses. */
  smart_send_time_enabled: boolean;
  quiet_start_hour: number;
  quiet_end_hour: number;
  send_step_minutes: number;
  max_defer_hours: number;
  /** Notify the record owner through the central unit on conflict resolution. */
  conflict_notify_owner: boolean;
  conflict_dedupe_window_hours: number;
}

export const NOTIFICATION_INTELLIGENCE_DEFAULTS: NotificationIntelligenceSettings = {
  enabled: false,
  fatigue_cap_per_day: 50,
  collapse_window_minutes: 60,
  urgent_score_floor: 80,
  kind_weights: { security_alert: 90, approval_due: 70, task_rejected: 60, no_holder: 65, sla_negative_duration: 75 },
  role_weights: { admin: 5, member: 0 },
  deadline_window_hours: 72,
  deadline_boost: 20,
  fatigue_cap_by_role: {},
  smart_send_time_enabled: false,
  quiet_start_hour: 22,
  quiet_end_hour: 7,
  send_step_minutes: 30,
  max_defer_hours: 12,
  conflict_notify_owner: false,
  conflict_dedupe_window_hours: 24,
};

/** Stored settings from before 12086 read with the new keys at their defaults. */
export function withIntelligenceDefaults(
  stored: Partial<NotificationIntelligenceSettings> | null | undefined,
): NotificationIntelligenceSettings {
  return { ...NOTIFICATION_INTELLIGENCE_DEFAULTS, ...(stored ?? {}) };
}

/** Kinds that always bypass collapse and the fatigue cap, whatever settings say. */
export const INTELLIGENCE_BYPASS_KINDS: readonly string[] = [
  'security_alert', 'escalation_notice', 'sla_escalation', 'approval_overdue_escalation',
];

export interface IntelligenceItem {
  id: string;
  kind: string;
  title: string;
  link: string | null;
  created_at: string;
  read_at: string | null;
  /** Linked task deadline (due/SLA/planned date) when the row carries one. */
  deadline_at?: string | null;
  recipient_role?: string | null;
}

export interface ScoredItem extends IntelligenceItem {
  priority_score: number;
  urgent: boolean;
  /** Why this score, in named parts; never a black-box number. */
  explain: string[];
  collapsed_count: number;
  /** Smart send-time suggestion (ISO) or null when no deferral is suggested. */
  suggested_send_at: string | null;
  send_explain: string[];
}

const clampScore = (v: number): number => Math.max(0, Math.min(100, Math.round(v)));

/** Priority from kind weight, unread state and age; every part is named. */
export function priorityScore(
  item: IntelligenceItem,
  settings: NotificationIntelligenceSettings,
  now: Date,
): { score: number; explain: string[] } {
  const explain: string[] = [];
  if (INTELLIGENCE_BYPASS_KINDS.includes(item.kind)) {
    return { score: 100, explain: [`kind ${item.kind} always bypasses collapse and the fatigue cap`] };
  }
  let score = settings.kind_weights[item.kind] ?? 30;
  explain.push(`kind ${item.kind} weight ${score}`);
  const roleWeight = item.recipient_role ? (settings.role_weights[item.recipient_role] ?? 0) : 0;
  if (roleWeight !== 0) { score += roleWeight; explain.push(`role ${item.recipient_role} ${roleWeight > 0 ? '+' : ''}${roleWeight}`); }
  if (item.deadline_at && !item.read_at) {
    const hours = (Date.parse(item.deadline_at) - now.getTime()) / 3600000;
    if (Number.isFinite(hours) && hours < 0) { score += settings.deadline_boost; explain.push(`deadline overdue +${settings.deadline_boost}`); }
    else if (Number.isFinite(hours) && hours <= settings.deadline_window_hours) {
      const boost = Math.max(1, Math.round(settings.deadline_boost * (1 - hours / Math.max(1, settings.deadline_window_hours))));
      score += boost; explain.push(`deadline within ${settings.deadline_window_hours}h +${boost}`);
    }
  }
  if (!item.read_at) { score += 15; explain.push('unread +15'); }
  const ageHours = Math.max(0, (now.getTime() - Date.parse(item.created_at)) / 3600000);
  if (!item.read_at && ageHours >= 24) { score += 10; explain.push('unread over a day +10'); }
  else if (!item.read_at && ageHours >= 4) { score += 5; explain.push('unread over four hours +5'); }
  return { score: clampScore(score), explain };
}

/**
 * Score, collapse exact repeats inside the window (the newest survives with
 * the count named) and order urgent-first. Bypass kinds are never collapsed.
 */
export function scoreAndCollapse(
  items: IntelligenceItem[],
  settings: NotificationIntelligenceSettings,
  now: Date,
): ScoredItem[] {
  const sorted = [...items].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const kept: ScoredItem[] = [];
  const seen = new Map<string, ScoredItem>();
  for (const item of sorted) {
    const { score, explain } = priorityScore(item, settings, now);
    const key = `${item.kind}|${item.title}|${item.link ?? ''}`;
    const prior = seen.get(key);
    if (
      prior && !INTELLIGENCE_BYPASS_KINDS.includes(item.kind)
      && Math.abs(Date.parse(prior.created_at) - Date.parse(item.created_at)) <= settings.collapse_window_minutes * 60000
    ) {
      prior.collapsed_count += 1;
      continue;
    }
    const send = smartSendTime(item, settings, now, score >= settings.urgent_score_floor);
    const scored: ScoredItem = {
      ...item, priority_score: score, urgent: score >= settings.urgent_score_floor,
      explain, collapsed_count: 0,
      suggested_send_at: send.suggested_send_at, send_explain: send.explain,
    };
    kept.push(scored);
    seen.set(key, scored);
  }
  for (const k of kept) {
    if (k.collapsed_count > 0) k.explain = [...k.explain, `${k.collapsed_count} exact repeat(s) collapsed inside ${settings.collapse_window_minutes} minutes`];
  }
  return kept.sort((a, b) => b.priority_score - a.priority_score || Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** Fatigue: unread today against the cap; bypass kinds never count against the user. */
export function fatigueState(
  items: IntelligenceItem[],
  settings: NotificationIntelligenceSettings,
  now: Date,
  role?: string | null,
): { unread_today: number; cap: number; over_cap: boolean; role: string | null } {
  const dayStart = new Date(now); dayStart.setUTCHours(0, 0, 0, 0);
  const unread = items.filter(
    (i) => !i.read_at && Date.parse(i.created_at) >= dayStart.getTime() && !INTELLIGENCE_BYPASS_KINDS.includes(i.kind),
  ).length;
  const cap = (role ? settings.fatigue_cap_by_role[role] : undefined) ?? settings.fatigue_cap_per_day;
  return { unread_today: unread, cap, over_cap: unread > cap, role: role ?? null };
}

const inQuietHours = (hour: number, start: number, end: number): boolean =>
  start === end ? false : start < end ? hour >= start && hour < end : hour >= start || hour < end;

/**
 * Smart send-time: while enabled and the item is not urgent/bypass, suggest
 * the first step outside the quiet hours, never deferring past max_defer_hours
 * or past a deadline. A suggestion only; nothing is held or suppressed here.
 */
export function smartSendTime(
  item: IntelligenceItem,
  settings: NotificationIntelligenceSettings,
  now: Date,
  urgent: boolean,
): { suggested_send_at: string | null; explain: string[] } {
  if (!settings.smart_send_time_enabled) return { suggested_send_at: null, explain: ['smart send-time off'] };
  if (urgent || INTELLIGENCE_BYPASS_KINDS.includes(item.kind)) {
    return { suggested_send_at: null, explain: ['urgent: send now, quiet hours never defer it'] };
  }
  if (!inQuietHours(now.getUTCHours(), settings.quiet_start_hour, settings.quiet_end_hour)) {
    return { suggested_send_at: null, explain: ['outside quiet hours: send now'] };
  }
  const stepMs = Math.max(1, settings.send_step_minutes) * 60000;
  const limit = now.getTime() + Math.max(0, settings.max_defer_hours) * 3600000;
  let at = now.getTime() + stepMs;
  while (at <= limit && inQuietHours(new Date(at).getUTCHours(), settings.quiet_start_hour, settings.quiet_end_hour)) at += stepMs;
  if (at > limit) return { suggested_send_at: null, explain: [`quiet hours outlast the ${settings.max_defer_hours}h deferral cap: send now`] };
  if (item.deadline_at && at > Date.parse(item.deadline_at)) {
    return { suggested_send_at: null, explain: ['deadline comes before quiet hours end: send now'] };
  }
  return {
    suggested_send_at: new Date(at).toISOString(),
    explain: [`inside quiet hours ${settings.quiet_start_hour}:00-${settings.quiet_end_hour}:00: suggest ${new Date(at).toISOString()}`],
  };
}

export type ConflictChoice = 'mine' | 'theirs' | 'merge';
export interface ConflictFieldChoice { field: string; choice: ConflictChoice; attachment?: boolean }
export interface ConflictResolutionInput {
  record_ref: string;
  owner_user_id: string;
  server_version: number;
  base_version: number;
  fields: ConflictFieldChoice[];
  recovered_fields?: string[];
  keep_both?: boolean;
  link?: string | null;
}
export interface ConflictResolutionPlan {
  ok: boolean;
  /** Fields with no explicit choice: resolution is refused, never guessed. */
  unresolved: string[];
  audit: Record<string, unknown>;
  notify_owner: boolean;
  dedupe_key: string;
  explain: string[];
}

/**
 * Offline conflict resolution plan (PLATREV-29 residual): every conflicted
 * field needs an explicit mine/theirs/merge choice, attachment fields keep
 * both versions, a moved server version refuses the plan (rebase first), and
 * the audit + owner-notify payload is named before anything is written.
 */
export function planConflictResolution(
  input: ConflictResolutionInput,
  settings: NotificationIntelligenceSettings,
): ConflictResolutionPlan {
  const explain: string[] = [];
  const unresolved = input.fields.filter((f) => !['mine', 'theirs', 'merge'].includes(f.choice)).map((f) => f.field);
  if (input.fields.length === 0) unresolved.push('(no fields)');
  if (input.server_version !== input.base_version) {
    explain.push(`server version ${input.server_version} moved past base ${input.base_version}: rebase, no silent overwrite`);
    unresolved.push('(server version moved)');
  }
  const attachments = input.fields.filter((f) => f.attachment).map((f) => f.field);
  if (attachments.length) explain.push(`attachment fields keep both versions: ${attachments.join(', ')}`);
  const counts = { mine: 0, theirs: 0, merge: 0 } as Record<ConflictChoice, number>;
  for (const f of input.fields) if (f.choice in counts) counts[f.choice] += 1;
  explain.push(`choices mine ${counts.mine}, theirs ${counts.theirs}, merge ${counts.merge}`);
  const notify = settings.enabled && settings.conflict_notify_owner;
  explain.push(notify ? 'owner notified through the central notifications unit' : 'owner notify off in settings: audit only');
  return {
    ok: unresolved.length === 0,
    unresolved,
    audit: {
      record_ref: input.record_ref, server_version: input.server_version, base_version: input.base_version,
      fields: input.fields, recovered_fields: input.recovered_fields ?? [],
      keep_both: input.keep_both !== false, attachment_fields: attachments, counts,
    },
    notify_owner: notify,
    dedupe_key: `conflict:${input.record_ref}:${input.server_version}`,
    explain,
  };
}
