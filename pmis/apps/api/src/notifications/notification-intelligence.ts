/**
 * Notification intelligence: the one priority/fatigue decision above the central
 * notifications unit. Grouping by source record is NOT re-implemented here (it
 * lives in the inbox grouping carrier), and quiet hours, digest timing and
 * escalation stay with the personal layer and the escalation plan. What is new
 * is only this: a per-recipient fatigue budget and a priority score that decide,
 * for one notice, whether it goes now, joins the digest, is deferred by fatigue,
 * or is suppressed as an exact duplicate inside the duplicate window. A
 * mandatory kind always goes now. Everything is OFF by default: while disabled
 * the decision is `immediate`, exactly the behaviour before this module, so no
 * notice is ever held by a setting an admin did not switch on.
 *
 * Complete settings (setting key `notifications.intelligence`): an admin only
 * chooses, activates and adds data; no coding is ever needed. `resolveSettings`
 * clamps every value into its safe range, so a stored value can never widen
 * the decision beyond the bounds below.
 */
export const NOTIFICATION_INTELLIGENCE_SETTINGS_KEY = "notifications.intelligence";

export interface NotificationIntelligenceSettings {
  /** Master switch. Default off: every notice is immediate, as before. */
  enabled: boolean;
  /** Notices one recipient may receive inside the fatigue window before low priority defers. */
  fatigueBudget: number;
  /** Fatigue window in minutes. */
  fatigueWindowMinutes: number;
  /** Score at or above which a notice is immediate even when the budget is spent. */
  immediateScore: number;
  /** Score below which a notice joins the digest instead of going now. */
  digestScore: number;
  /** An identical notice (same kind + entity + recipient) inside this window is a duplicate. */
  duplicateWindowMinutes: number;
  /** Kinds that always go now, whatever the score or the budget. */
  mandatoryKinds: string[];
  /** Weight of the sender-declared urgency (0..3) in the score. */
  urgencyWeight: number;
  /** Weight of a due/overdue deadline signal in the score. */
  deadlineWeight: number;
  /** Weight of the recipient being the ball holder / assignee in the score. */
  holderWeight: number;
}

export const NOTIFICATION_INTELLIGENCE_DEFAULTS: NotificationIntelligenceSettings = {
  enabled: false,
  fatigueBudget: 20,
  fatigueWindowMinutes: 60,
  immediateScore: 70,
  digestScore: 30,
  duplicateWindowMinutes: 15,
  mandatoryKinds: [],
  urgencyWeight: 15,
  deadlineWeight: 25,
  holderWeight: 20,
};

const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.min(max, Math.max(min, n));
};

/** Stored settings with every value clamped to its safe range; unknown keys are ignored. */
export function resolveNotificationIntelligenceSettings(
  stored: Partial<NotificationIntelligenceSettings> | null | undefined,
): NotificationIntelligenceSettings {
  const s = stored ?? {};
  const d = NOTIFICATION_INTELLIGENCE_DEFAULTS;
  const digestScore = clamp(s.digestScore, 0, 100, d.digestScore);
  return {
    enabled: s.enabled === true,
    fatigueBudget: Math.round(clamp(s.fatigueBudget, 1, 1000, d.fatigueBudget)),
    fatigueWindowMinutes: Math.round(clamp(s.fatigueWindowMinutes, 1, 10080, d.fatigueWindowMinutes)),
    immediateScore: clamp(s.immediateScore, digestScore, 100, Math.max(d.immediateScore, digestScore)),
    digestScore,
    duplicateWindowMinutes: Math.round(clamp(s.duplicateWindowMinutes, 0, 10080, d.duplicateWindowMinutes)),
    mandatoryKinds: Array.isArray(s.mandatoryKinds)
      ? [...new Set(s.mandatoryKinds.filter((k): k is string => typeof k === "string" && k.length > 0))].slice(0, 100)
      : [],
    urgencyWeight: clamp(s.urgencyWeight, 0, 100, d.urgencyWeight),
    deadlineWeight: clamp(s.deadlineWeight, 0, 100, d.deadlineWeight),
    holderWeight: clamp(s.holderWeight, 0, 100, d.holderWeight),
  };
}

export interface NotificationSignal {
  kind: string;
  /** Sender-declared urgency, 0 (routine) to 3 (critical). */
  urgency?: number;
  /** The notice is about a deadline that is due or overdue. */
  deadlineDue?: boolean;
  /** The recipient is the ball holder / assignee who must act. */
  recipientIsHolder?: boolean;
  /** Notices this recipient already received inside the fatigue window. */
  receivedInWindow?: number;
  /** Minutes since an identical notice (same kind + entity) went to this recipient, if any. */
  minutesSinceIdentical?: number | null;
}

export type NotificationDecisionKind = "immediate" | "digest" | "fatigue_deferred" | "duplicate_suppressed";

export interface NotificationDecision {
  decision: NotificationDecisionKind;
  /** Priority score 0..100, for the settings page and the delivery log. */
  score: number;
  reason: string;
}

/** The priority score of one notice under the settings; pure and deterministic. */
export function notificationPriorityScore(
  settings: NotificationIntelligenceSettings,
  signal: NotificationSignal,
): number {
  const urgency = clamp(signal.urgency, 0, 3, 0);
  const raw =
    urgency * settings.urgencyWeight +
    (signal.deadlineDue ? settings.deadlineWeight : 0) +
    (signal.recipientIsHolder ? settings.holderWeight : 0);
  return Math.round(clamp(raw, 0, 100, 0));
}

/**
 * The one decision. Order is deliberate: disabled and mandatory first (never
 * held), then exact duplicates, then score, then the fatigue budget — a high
 * score is never deferred by fatigue, and a low score never spends the budget.
 */
export function decideNotification(
  stored: Partial<NotificationIntelligenceSettings> | null | undefined,
  signal: NotificationSignal,
): NotificationDecision {
  const settings = resolveNotificationIntelligenceSettings(stored);
  const score = notificationPriorityScore(settings, signal);
  if (!settings.enabled) return { decision: "immediate", score, reason: "Notification intelligence is off." };
  if (settings.mandatoryKinds.includes(signal.kind))
    return { decision: "immediate", score, reason: "Mandatory kind: always immediate." };
  const since = signal.minutesSinceIdentical;
  if (
    settings.duplicateWindowMinutes > 0 &&
    typeof since === "number" &&
    Number.isFinite(since) &&
    since >= 0 &&
    since < settings.duplicateWindowMinutes
  )
    return { decision: "duplicate_suppressed", score, reason: "Identical notice inside the duplicate window." };
  if (score >= settings.immediateScore) return { decision: "immediate", score, reason: "Priority score is immediate." };
  if (score < settings.digestScore) return { decision: "digest", score, reason: "Priority score joins the digest." };
  const received = clamp(signal.receivedInWindow, 0, Number.MAX_SAFE_INTEGER, 0);
  if (received >= settings.fatigueBudget)
    return { decision: "fatigue_deferred", score, reason: "Recipient fatigue budget for the window is spent." };
  return { decision: "immediate", score, reason: "Within the fatigue budget." };
}
