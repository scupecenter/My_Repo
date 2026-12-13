/**
 * Automation noise reduction (9658, the central unit's one dedupe/grouping decision).
 *
 * Repeated alerts for the same state are grouped inside the window: the first is delivered, the
 * repeats are recorded as one grouped decision (`duplicate_grouped` in notification_decisions) and
 * not delivered again. Enforcement is the database trigger `zz_notifications_alert_dedupe` on the
 * one notifications table, after the policy gate (0530) and the personal gate (0583), so every
 * producer goes through it; this module is the same decision in TypeScript for the center service
 * and for the deterministic baseline measurement. No parallel notification engine.
 *
 * Urgent alerts (mandatory kinds, severity urgent/critical) and required escalation
 * (escalation_notice / sla_escalation, or an alert flagged escalation) ALWAYS bypass grouping and
 * are never suppressed, whatever the stored setting says: `urgent_bypass` is stored as true and the
 * admin door refuses to switch it off. Everything is off by default (`enabled: false`); while off,
 * delivery is exactly as before and the metrics only measure the repeats that would be grouped.
 */
export type AlertGroupingKey = "kind" | "title" | "link" | "task" | "channel" | "module" | "region" | "entity" | "state";

export interface AlertDedupeSettings {
  enabled: boolean;
  window_minutes: number;
  grouping_keys: AlertGroupingKey[];
  urgent_bypass: boolean;
}

export const ALERT_DEDUPE_DEFAULTS: AlertDedupeSettings = {
  enabled: false,
  window_minutes: 60,
  grouping_keys: ["kind", "title", "link"],
  urgent_bypass: true,
};

export const ESCALATION_KINDS: readonly string[] = ["escalation_notice", "sla_escalation"];

export interface DedupeAlert {
  recipient: string;
  kind: string;
  title: string;
  link?: string | null;
  task?: string | null;
  channel?: string;
  module?: string | null;
  region?: string | number | null;
  entity?: string | null;
  state?: string | null;
  severity?: string | null;
  mandatory?: boolean;
  escalation?: boolean;
  /** Minutes from the start of the sample (deterministic; the trigger uses created_at). */
  at_minutes: number;
}

export interface AlertDedupeMetrics {
  total: number;
  delivered: number;
  grouped: number;
  /** Repeats of an already-delivered same-state alert inside the window. */
  repeats: number;
  /** Duplicate alerts as a share of what was delivered, percent. */
  duplicate_pct: number;
  /** Actionable (first-of-state, urgent or escalation) alerts as a share of delivered, percent. */
  actionable_pct: number;
  escalation_total: number;
  escalation_delivered: number;
  /** Required escalations suppressed by grouping. Always 0. */
  lost_escalation: number;
}

export function isUrgentAlert(a: DedupeAlert): boolean {
  return a.mandatory === true || a.severity === "urgent" || a.severity === "critical";
}

export function isEscalationAlert(a: DedupeAlert): boolean {
  return a.escalation === true || ESCALATION_KINDS.includes(a.kind);
}

function groupKey(a: DedupeAlert, keys: AlertGroupingKey[]): string {
  const value = (k: AlertGroupingKey): string => {
    switch (k) {
      case "kind": return a.kind;
      case "title": return a.title;
      case "link": return a.link ?? "";
      case "task": return a.task ?? "";
      case "channel": return a.channel ?? "in_app";
      case "module": return a.module ?? "";
      case "region": return a.region == null ? "" : String(a.region);
      case "entity": return a.entity ?? a.link ?? "";
      case "state": return a.state ?? a.title;
    }
  };
  return [a.recipient, ...keys.map(value)].join("\u0000");
}

const pct = (n: number, d: number): number => (d === 0 ? 0 : Math.round((n / d) * 10000) / 100);

/** The one grouping decision over a sample, in arrival order. The window is anchored at the first
 *  delivered alert of a group (a grouped repeat does not extend it), matching the trigger. */
export function dedupeAlerts(alerts: DedupeAlert[], settings: AlertDedupeSettings): {
  delivered: DedupeAlert[];
  grouped: DedupeAlert[];
  metrics: AlertDedupeMetrics;
} {
  const anchors = new Map<string, number>();
  const delivered: DedupeAlert[] = [];
  const grouped: DedupeAlert[] = [];
  let repeats = 0;
  let escalationTotal = 0;
  let escalationDelivered = 0;
  for (const a of alerts) {
    const bypass = isUrgentAlert(a) || isEscalationAlert(a);
    if (isEscalationAlert(a)) escalationTotal += 1;
    if (bypass) {
      delivered.push(a);
      if (isEscalationAlert(a)) escalationDelivered += 1;
      continue;
    }
    const key = groupKey(a, settings.grouping_keys);
    const anchor = anchors.get(key);
    const repeat = anchor !== undefined && a.at_minutes - anchor < settings.window_minutes;
    if (repeat) {
      repeats += 1;
      if (settings.enabled) {
        grouped.push(a);
        continue;
      }
      delivered.push(a); // off: measured as a repeat, delivered exactly as before
      continue;
    }
    anchors.set(key, a.at_minutes);
    delivered.push(a);
  }
  const actionableDelivered = delivered.length - (settings.enabled ? 0 : repeats);
  return {
    delivered,
    grouped,
    metrics: {
      total: alerts.length,
      delivered: delivered.length,
      grouped: grouped.length,
      repeats,
      duplicate_pct: pct(settings.enabled ? 0 : repeats, delivered.length),
      actionable_pct: pct(actionableDelivered, delivered.length),
      escalation_total: escalationTotal,
      escalation_delivered: escalationDelivered,
      lost_escalation: escalationTotal - escalationDelivered,
    },
  };
}
