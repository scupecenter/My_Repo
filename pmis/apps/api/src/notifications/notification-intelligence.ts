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
}

export const NOTIFICATION_INTELLIGENCE_DEFAULTS: NotificationIntelligenceSettings = {
  enabled: false,
  fatigue_cap_per_day: 50,
  collapse_window_minutes: 60,
  urgent_score_floor: 80,
  kind_weights: { security_alert: 90, approval_due: 70, task_rejected: 60, no_holder: 65, sla_negative_duration: 75 },
};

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
}

export interface ScoredItem extends IntelligenceItem {
  priority_score: number;
  urgent: boolean;
  /** Why this score, in named parts; never a black-box number. */
  explain: string[];
  collapsed_count: number;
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
    const scored: ScoredItem = {
      ...item, priority_score: score, urgent: score >= settings.urgent_score_floor,
      explain, collapsed_count: 0,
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
): { unread_today: number; cap: number; over_cap: boolean } {
  const dayStart = new Date(now); dayStart.setUTCHours(0, 0, 0, 0);
  const unread = items.filter(
    (i) => !i.read_at && Date.parse(i.created_at) >= dayStart.getTime() && !INTELLIGENCE_BYPASS_KINDS.includes(i.kind),
  ).length;
  return { unread_today: unread, cap: settings.fatigue_cap_per_day, over_cap: unread > settings.fatigue_cap_per_day };
}
