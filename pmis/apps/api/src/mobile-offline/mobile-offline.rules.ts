/**
 * Item 85 (migration 999655): offline-first mobile rules, pure and shared by the
 * replay service and its tests. The queueable targets are exactly daily_plan,
 * quality, permits_hse and field_assignments; approvals and security changes
 * stay online-only and have no op kind here. The conflict policy comes from the
 * settings-engine key mobile.offline_sync (flag OFF by default): manual review
 * unless an admin enabled auto-resolve with server_wins / last_write_wins, and
 * last_write_wins falls back to manual review on a tie or unreadable time, so a
 * conflict is never settled by guessing and never written silently.
 */
export const OFFLINE_FIRST_REGISTERS = ['quality', 'permits_hse', 'field_assignments'] as const;
export type OfflineFirstRegister = (typeof OFFLINE_FIRST_REGISTERS)[number];

export const OFFLINE_OP_KINDS = [
  'register_create',
  'register_edit',
  'daily_plan_add_site',
  'daily_plan_save_row',
] as const;
export type OfflineOpKind = (typeof OFFLINE_OP_KINDS)[number];

export type ConflictPolicy = 'manual_review' | 'server_wins' | 'last_write_wins';

export interface OfflineSyncSettings {
  enabled: boolean;
  conflict_policy: ConflictPolicy;
  auto_resolve: boolean;
  keep_both_versions: boolean;
  notify_on_conflict: boolean;
  delta_page_size: number;
  max_ops_per_batch: number;
  remote_wipe_enabled: boolean;
  review_task_sla_hours: number;
}

export const OFFLINE_SYNC_DEFAULTS: OfflineSyncSettings = {
  enabled: false,
  conflict_policy: 'manual_review',
  auto_resolve: false,
  keep_both_versions: true,
  notify_on_conflict: true,
  delta_page_size: 200,
  max_ops_per_batch: 50,
  remote_wipe_enabled: true,
  review_task_sla_hours: 48,
};

/** Safe reader over the stored settings row: anything unknown reads as the OFF defaults. */
export function resolveOfflineSyncSettings(stored: unknown): OfflineSyncSettings {
  const v = (stored && typeof stored === 'object' && !Array.isArray(stored)
    ? stored
    : {}) as Record<string, unknown>;
  const d = OFFLINE_SYNC_DEFAULTS;
  const clampInt = (x: unknown, lo: number, hi: number, fallback: number): number =>
    typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : fallback;
  return {
    enabled: v.enabled === true,
    conflict_policy:
      v.conflict_policy === 'server_wins' || v.conflict_policy === 'last_write_wins'
        ? v.conflict_policy
        : 'manual_review',
    auto_resolve: v.auto_resolve === true,
    keep_both_versions: v.keep_both_versions !== false,
    notify_on_conflict: v.notify_on_conflict !== false,
    delta_page_size: clampInt(v.delta_page_size, 1, 500, d.delta_page_size),
    max_ops_per_batch: clampInt(v.max_ops_per_batch, 1, 200, d.max_ops_per_batch),
    remote_wipe_enabled: v.remote_wipe_enabled !== false,
    review_task_sla_hours: clampInt(v.review_task_sla_hours, 1, 720, d.review_task_sla_hours),
  };
}

export interface OfflineOp {
  /** Idempotency identity of the queued operation; a replay returns the first answer. */
  client_op_id: string;
  kind: OfflineOpKind;
  register_key?: OfflineFirstRegister;
  target_record_id?: string;
  /** Server version read on the device; an edit conflicts when the server moved on. */
  base_version?: number;
  client_updated_at?: string;
  payload: Record<string, unknown>;
}

export type ConflictDecision =
  | { outcome: 'apply' }
  | { outcome: 'server_wins'; reason: 'conflict_server_wins' }
  | { outcome: 'manual_review'; reason: 'conflict_manual_review' };

/**
 * Settle one edit whose server version moved past base_version. No conflict
 * (versions equal) applies normally. With a conflict: manual review by
 * default; server_wins / last_write_wins only when the admin enabled
 * auto-resolve, and last_write_wins applies the local edit only when the
 * client write is strictly newer than the server write.
 */
export function decideConflict(
  settings: OfflineSyncSettings,
  op: Pick<OfflineOp, 'base_version' | 'client_updated_at'>,
  server: { version: number; updated_at?: string | null },
): ConflictDecision {
  if (op.base_version === undefined || op.base_version === server.version) return { outcome: 'apply' };
  if (!settings.auto_resolve || settings.conflict_policy === 'manual_review') {
    return { outcome: 'manual_review', reason: 'conflict_manual_review' };
  }
  if (settings.conflict_policy === 'server_wins') {
    return { outcome: 'server_wins', reason: 'conflict_server_wins' };
  }
  const localAt = Date.parse(op.client_updated_at ?? '');
  const serverAt = Date.parse(server.updated_at ?? '');
  if (!Number.isFinite(localAt) || !Number.isFinite(serverAt) || localAt === serverAt) {
    return { outcome: 'manual_review', reason: 'conflict_manual_review' };
  }
  return localAt > serverAt
    ? { outcome: 'apply' }
    : { outcome: 'server_wins', reason: 'conflict_server_wins' };
}

/** The canonical automation event names (source 'mobile' in the one outbox door). */
export const MOBILE_SYNC_EVENTS = {
  completed: 'mobile.sync_completed',
  conflict: 'mobile.sync_conflict',
  failed: 'mobile.sync_failed',
} as const;
