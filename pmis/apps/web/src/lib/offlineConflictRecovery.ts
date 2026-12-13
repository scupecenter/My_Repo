/**
 * Mobile offline conflict recovery: the field-level recovery decision for a
 * queued offline edit whose server version moved on. The outbox, its order,
 * tries and attention queue stay with fieldOutbox/fieldSync, the senders stay
 * with fieldOffline (a conflict there needs attention and nothing is
 * overwritten), and the whole-record conflict rule stays with the Connect
 * Mobile contract (manual review by default). What is new is only the
 * recovery plan: a three-way field merge (base / local / server) so fields
 * only one side changed recover automatically, fields both sides changed go
 * to manual review with both values kept, and the retry backoff is one
 * schedule instead of a guess. Approvals are never recovered here: they are
 * online-only and never enter the offline queue. Everything is OFF by
 * default; while disabled the plan is manual review, exactly as before.
 *
 * Complete settings (stored with the field/mobile settings): an admin only
 * chooses, activates and adds data; no coding is ever needed.
 */
export const OFFLINE_CONFLICT_RECOVERY_SETTINGS_KEY = 'mobile.offline_conflict_recovery';

export interface OfflineConflictRecoverySettings {
  /** Master switch. Default off: every conflict is manual review, as before. */
  enabled: boolean;
  /** Auto-merge fields only one side changed. Off keeps every conflict manual. */
  autoMergeNonOverlapping: boolean;
  /** Fields that never auto-merge, even when only one side changed them. */
  manualFields: string[];
  /** Keep the losing/both values in the recovery record instead of discarding one. */
  keepBothVersions: boolean;
  /** First retry delay in seconds; each retry doubles it. */
  backoffBaseSeconds: number;
  /** Retry delay cap in seconds. */
  backoffCapSeconds: number;
  /** Retries after which the action needs attention instead of another retry. */
  maxRetries: number;
}

export const OFFLINE_CONFLICT_RECOVERY_DEFAULTS: OfflineConflictRecoverySettings = {
  enabled: false,
  autoMergeNonOverlapping: false,
  manualFields: [],
  keepBothVersions: true,
  backoffBaseSeconds: 30,
  backoffCapSeconds: 1800,
  maxRetries: 5,
};

const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(max, Math.max(min, n));
};

export function resolveOfflineConflictRecoverySettings(
  stored: Partial<OfflineConflictRecoverySettings> | null | undefined,
): OfflineConflictRecoverySettings {
  const s = stored ?? {};
  const d = OFFLINE_CONFLICT_RECOVERY_DEFAULTS;
  const base = Math.round(clamp(s.backoffBaseSeconds, 1, 86400, d.backoffBaseSeconds));
  return {
    enabled: s.enabled === true,
    autoMergeNonOverlapping: s.autoMergeNonOverlapping === true,
    manualFields: Array.isArray(s.manualFields)
      ? [...new Set(s.manualFields.filter((f): f is string => typeof f === 'string' && f.length > 0))].slice(0, 200)
      : [],
    keepBothVersions: s.keepBothVersions !== false,
    backoffBaseSeconds: base,
    backoffCapSeconds: Math.round(clamp(s.backoffCapSeconds, base, 604800, Math.max(d.backoffCapSeconds, base))),
    maxRetries: Math.round(clamp(s.maxRetries, 0, 50, d.maxRetries)),
  };
}

export type FieldValues = Record<string, unknown>;

export interface ConflictField {
  field: string;
  base: unknown;
  local: unknown;
  server: unknown;
}

export interface OfflineRecoveryPlan {
  decision: 'auto_merged' | 'manual_review' | 'already_in_sync';
  /** The merged values to rebase onto the current server version; null on manual review. */
  merged: FieldValues | null;
  /** Fields both sides changed differently (or manual fields): both values kept. */
  conflicts: ConflictField[];
  /** Fields recovered from the local edit without a conflict. */
  recoveredFields: string[];
  keepBothVersions: boolean;
  reason: string;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The three-way recovery plan. A field changed only locally is recovered, a
 * field changed only on the server keeps the server value, a field changed
 * by both to the same value is in sync, and a field changed by both
 * differently is a conflict. One conflict (or one manual field) holds the
 * whole edit for manual review: a partial silent overwrite never happens.
 */
export function planOfflineConflictRecovery(
  stored: Partial<OfflineConflictRecoverySettings> | null | undefined,
  base: FieldValues,
  local: FieldValues,
  server: FieldValues,
): OfflineRecoveryPlan {
  const settings = resolveOfflineConflictRecoverySettings(stored);
  const fields = [...new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(server)])].sort();
  const conflicts: ConflictField[] = [];
  const recoveredFields: string[] = [];
  const merged: FieldValues = {};
  for (const field of fields) {
    const b = base[field];
    const l = local[field];
    const s = server[field];
    const localChanged = !same(b, l);
    const serverChanged = !same(b, s);
    if (localChanged && serverChanged && !same(l, s)) {
      conflicts.push({ field, base: b, local: l, server: s });
      merged[field] = s;
    } else if (localChanged && settings.manualFields.includes(field)) {
      conflicts.push({ field, base: b, local: l, server: s });
      merged[field] = s;
    } else if (localChanged) {
      merged[field] = l;
      if (!same(l, s)) recoveredFields.push(field);
    } else {
      merged[field] = s;
    }
  }
  if (conflicts.length === 0 && recoveredFields.length === 0)
    return {
      decision: 'already_in_sync',
      merged,
      conflicts,
      recoveredFields,
      keepBothVersions: settings.keepBothVersions,
      reason: 'Local and server values already agree.',
    };
  if (!settings.enabled || !settings.autoMergeNonOverlapping || conflicts.length > 0)
    return {
      decision: 'manual_review',
      merged: null,
      conflicts,
      recoveredFields,
      keepBothVersions: settings.keepBothVersions,
      reason: !settings.enabled
        ? 'Offline conflict recovery is off: manual review, as before.'
        : conflicts.length > 0
          ? 'Both sides changed the same field: manual review with both values kept.'
          : 'Automatic merge is off: manual review.',
    };
  return {
    decision: 'auto_merged',
    merged,
    conflicts,
    recoveredFields,
    keepBothVersions: settings.keepBothVersions,
    reason: 'Only non-overlapping fields changed: recovered onto the current server version.',
  };
}

/** The one retry schedule: exponential backoff, capped; null when retries are exhausted. */
export function offlineRetryDelaySeconds(
  stored: Partial<OfflineConflictRecoverySettings> | null | undefined,
  attempt: number,
): number | null {
  const settings = resolveOfflineConflictRecoverySettings(stored);
  const n = Math.floor(clamp(attempt, 0, Number.MAX_SAFE_INTEGER, 0));
  if (n >= settings.maxRetries) return null;
  return Math.min(settings.backoffCapSeconds, settings.backoffBaseSeconds * 2 ** n);
}
