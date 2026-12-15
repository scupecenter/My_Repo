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
// Settings: ui.features section field_pwa, conflict_* keys (migration 9949, Settings > Screens > Field mode).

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
  /** Attachment fields never auto-merge; both versions stay for the inbox. */
  attachmentFields: string[];
  /** Notify the record owner when a conflict is resolved. */
  notifyOnResolve: boolean;
}

const OFFLINE_CONFLICT_RECOVERY_DEFAULTS: OfflineConflictRecoverySettings = {
  enabled: false,
  autoMergeNonOverlapping: false,
  manualFields: [],
  keepBothVersions: true,
  backoffBaseSeconds: 30,
  backoffCapSeconds: 1800,
  maxRetries: 5,
  attachmentFields: [],
  notifyOnResolve: true,
};

const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(max, Math.max(min, n));
};

function resolveOfflineConflictRecoverySettings(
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
    attachmentFields: Array.isArray(s.attachmentFields)
      ? [...new Set(s.attachmentFields.filter((x): x is string => typeof x === 'string' && x.length > 0))].slice(0, 200)
      : [],
    notifyOnResolve: s.notifyOnResolve !== false,
  };
}

export type FieldValues = Record<string, unknown>;

interface ConflictField {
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
  /** Local values of recoveredFields, kept even when the plan is manual review. */
  recovered: FieldValues;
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
  const fields = [...new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(server)])].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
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
    } else if (localChanged && (settings.manualFields.includes(field) || settings.attachmentFields.includes(field))) {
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
      recovered: Object.fromEntries(recoveredFields.map((f) => [f, merged[f]])),
      reason: 'Local and server values already agree.',
    };
  if (!settings.enabled || !settings.autoMergeNonOverlapping || conflicts.length > 0)
    return {
      decision: 'manual_review',
      merged: null,
      conflicts,
      recoveredFields,
      keepBothVersions: settings.keepBothVersions,
      recovered: Object.fromEntries(recoveredFields.map((f) => [f, merged[f]])),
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
    recovered: Object.fromEntries(recoveredFields.map((f) => [f, merged[f]])),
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

export type ConflictChoice = 'mine' | 'theirs' | 'merge';
export interface ConflictInboxItem {
  id: string;
  recordId: string;
  /** Server version the inbox resolution must rebase onto. */
  serverVersion: number;
  fields: ConflictField[];
  /** Attachment fields in conflict: both versions kept, never overwritten. */
  attachmentFields: string[];
  /** Non-conflicting local values recovered onto the server version (never dropped). */
  recovered: FieldValues;
  keepBothVersions: boolean;
}
export interface ConflictResolution {
  decision: 'resolved' | 'manual_review';
  /** Values to send as a fresh edit on the server version; null while unresolved. */
  merged: FieldValues | null;
  audit: { action: 'offline_conflict_resolved' | 'offline_conflict_held'; recordId: string; serverVersion: number; choices: Record<string, ConflictChoice>; recoveredFields: string[]; attachmentFields: string[]; keepBothVersions: boolean };
  notifyOwner: boolean;
  reason: string;
}

/** Build one conflict-inbox item (mobile + web read the same shape) from a recovery plan. */
export function conflictInboxItem(
  stored: Partial<OfflineConflictRecoverySettings> | null | undefined,
  id: string,
  recordId: string,
  serverVersion: number,
  plan: OfflineRecoveryPlan,
): ConflictInboxItem {
  const settings = resolveOfflineConflictRecoverySettings(stored);
  return {
    id,
    recordId,
    serverVersion,
    fields: plan.conflicts,
    attachmentFields: plan.conflicts.map((c) => c.field).filter((x) => settings.attachmentFields.includes(x)),
    recovered: { ...plan.recovered },
    keepBothVersions: settings.keepBothVersions,
  };
}

/** Resolve an inbox item by per-field keep-mine / keep-theirs / merge choice. Every conflict
 *  field needs a choice; a missing choice, a merge of two different scalars, or recovery off
 *  holds the whole edit for manual review — nothing is silently overwritten. The audit entry
 *  and owner notification are part of the result, not an afterthought. */
export function resolveConflictInboxItem(
  stored: Partial<OfflineConflictRecoverySettings> | null | undefined,
  item: ConflictInboxItem,
  server: FieldValues,
  choices: Record<string, ConflictChoice>,
): ConflictResolution {
  const settings = resolveOfflineConflictRecoverySettings(stored);
  const held = (reason: string): ConflictResolution => ({
    decision: 'manual_review',
    merged: null,
    audit: { action: 'offline_conflict_held', recordId: item.recordId, serverVersion: item.serverVersion, choices, recoveredFields: Object.keys(item.recovered ?? {}), attachmentFields: item.attachmentFields, keepBothVersions: item.keepBothVersions },
    notifyOwner: false,
    reason,
  });
  if (!settings.enabled) return held('Offline conflict recovery is off: manual review, as before.');
  const merged: FieldValues = { ...server, ...(item.recovered ?? {}) };
  for (const c of item.fields) {
    const choice = choices[c.field];
    if (!choice) return held(`Field ${c.field} has no keep-mine/theirs/merge choice yet.`);
    if (choice === 'mine') merged[c.field] = c.local;
    else if (choice === 'theirs') merged[c.field] = c.server;
    else if (Array.isArray(c.local) && Array.isArray(c.server))
      merged[c.field] = [...new Set([...c.server, ...c.local].map((v) => JSON.stringify(v)))].map((v) => JSON.parse(v) as unknown);
    else if (same(c.local, c.server)) merged[c.field] = c.local;
    else return held(`Field ${c.field} cannot merge two different values: choose mine or theirs.`);
  }
  return {
    decision: 'resolved',
    merged,
    audit: { action: 'offline_conflict_resolved', recordId: item.recordId, serverVersion: item.serverVersion, choices, recoveredFields: Object.keys(item.recovered ?? {}), attachmentFields: item.attachmentFields, keepBothVersions: item.keepBothVersions },
    notifyOwner: settings.notifyOnResolve,
    reason: 'Every conflict field resolved by an explicit choice on the current server version.',
  };
}
