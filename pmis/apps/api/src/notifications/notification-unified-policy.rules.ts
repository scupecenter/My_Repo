/**
 * ARCH46-20261221-44: one notification unit, one mobile path, one
 * archive/delete policy.
 *
 * - Central unit: NotificationCenterService.emit() is the only intake and
 *   notify() the only writer (guarded by check-notify-writer.sh in this
 *   carrier). Connect is a channel, never the owner.
 * - Mobile: exactly one path, `mobile_push`, routed by the center to the
 *   connect-mobile push service. No module sends mobile push directly;
 *   quiet hours and personal preferences govern it like every channel,
 *   mandatory kinds excepted.
 * - Archive/delete: one declared lifecycle for every notification, driven
 *   by settings (key `notification.lifecycle`), never per-module rules.
 */
export interface NotificationLifecycleSettings {
  /** Days an active notification stays active before archiving. */
  archiveAfterDays: number;
  /** Days archived before soft-delete (tombstone). */
  deleteAfterArchiveDays: number;
  /** Days a soft-deleted notification can be restored. */
  restoreWindowDays: number;
  /** Hard delete after restore window; requires admin + reason + audit. */
  hardDeleteEnabled: boolean;
  /** Mobile push through the one center route. */
  mobilePushEnabled: boolean;
  /** Respect quiet hours for mobile push (mandatory kinds bypass). */
  mobileQuietHours: boolean;
}
export const NOTIFICATION_LIFECYCLE_DEFAULTS: NotificationLifecycleSettings = {
  archiveAfterDays: 180, deleteAfterArchiveDays: 365, restoreWindowDays: 30,
  hardDeleteEnabled: false, mobilePushEnabled: true, mobileQuietHours: true,
};
export function validateNotificationLifecycleSettings(raw: unknown): NotificationLifecycleSettings {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('notification.lifecycle must be an object');
  const allowed = new Set(Object.keys(NOTIFICATION_LIFECYCLE_DEFAULTS));
  for (const k of Object.keys(raw as object)) if (!allowed.has(k)) throw new Error(`notification.lifecycle: unknown key ${k}`);
  const out = { ...NOTIFICATION_LIFECYCLE_DEFAULTS, ...(raw as Partial<NotificationLifecycleSettings>) };
  for (const k of ['archiveAfterDays','deleteAfterArchiveDays','restoreWindowDays'] as const)
    if (!Number.isInteger(out[k]) || out[k] < 1 || out[k] > 3650) throw new Error(`notification.lifecycle.${k} must be an integer 1..3650`);
  for (const k of ['hardDeleteEnabled','mobilePushEnabled','mobileQuietHours'] as const)
    if (typeof out[k] !== 'boolean') throw new Error(`notification.lifecycle.${k} must be boolean`);
  return out;
}

export const MOBILE_CHANNEL = 'mobile_push' as const;
/** The one mobile route decision; every other channel decision stays in the center. */
export function mobileRoute(input: {
  settings?: NotificationLifecycleSettings; mandatory?: boolean;
  inQuietHours?: boolean; deviceRegistered?: boolean; personalOptOut?: boolean;
}): { send: boolean; channel: typeof MOBILE_CHANNEL; reason: string } {
  const s = input.settings ?? NOTIFICATION_LIFECYCLE_DEFAULTS;
  const no = (reason: string) => ({ send: false, channel: MOBILE_CHANNEL, reason });
  if (!s.mobilePushEnabled) return no('mobile_disabled_in_settings');
  if (!input.deviceRegistered) return no('no_registered_device');
  if (input.personalOptOut && !input.mandatory) return no('personal_opt_out');
  if (s.mobileQuietHours && input.inQuietHours && !input.mandatory) return no('quiet_hours');
  return { send: true, channel: MOBILE_CHANNEL, reason: input.mandatory ? 'mandatory' : 'routed_by_center' };
}

export type NotificationState = 'active' | 'archived' | 'deleted' | 'purged';
export interface LifecycleInput {
  state: NotificationState; createdAt: string; archivedAt?: string | null; deletedAt?: string | null;
  read?: boolean; mandatory?: boolean; legalHold?: boolean; now?: string;
  settings?: NotificationLifecycleSettings;
}
/** Next state under the one policy; legal hold and mandatory-unread never move. */
export function nextNotificationState(i: LifecycleInput): { state: NotificationState; reason: string } {
  const s = i.settings ?? NOTIFICATION_LIFECYCLE_DEFAULTS;
  const now = i.now ? Date.parse(i.now) : Date.now();
  const days = (from?: string | null) => from == null ? -1 : (now - Date.parse(from)) / 86400000;
  if (i.legalHold) return { state: i.state, reason: 'legal_hold' };
  if (i.state === 'active') {
    if (i.mandatory && !i.read) return { state: 'active', reason: 'mandatory_unread' };
    return days(i.createdAt) >= s.archiveAfterDays
      ? { state: 'archived', reason: 'archive_after_days' } : { state: 'active', reason: 'within_retention' };
  }
  if (i.state === 'archived')
    return days(i.archivedAt ?? i.createdAt) >= s.deleteAfterArchiveDays
      ? { state: 'deleted', reason: 'delete_after_archive_days' } : { state: 'archived', reason: 'within_archive' };
  if (i.state === 'deleted') {
    if (!s.hardDeleteEnabled) return { state: 'deleted', reason: 'hard_delete_disabled' };
    return days(i.deletedAt) >= s.restoreWindowDays
      ? { state: 'purged', reason: 'restore_window_elapsed' } : { state: 'deleted', reason: 'restorable' };
  }
  return { state: 'purged', reason: 'terminal' };
}
/** Manual delete/archive guard: scope-fenced, reasoned, audited; never cross-project. */
export function canManuallyTransition(input: {
  action: 'archive' | 'delete' | 'restore' | 'purge'; isAdmin?: boolean; reason?: string;
  ownerId: string; actorId: string; projectId?: string | null; authorizedProjectIds: string[];
  legalHold?: boolean; settings?: NotificationLifecycleSettings;
}): { allowed: boolean; reason: string } {
  const s = input.settings ?? NOTIFICATION_LIFECYCLE_DEFAULTS;
  if (input.legalHold) return { allowed: false, reason: 'legal_hold' };
  if (input.projectId != null && !input.authorizedProjectIds.includes(input.projectId) && !input.isAdmin)
    return { allowed: false, reason: 'project_not_authorized' };
  if (input.action === 'purge') {
    if (!s.hardDeleteEnabled) return { allowed: false, reason: 'hard_delete_disabled' };
    if (!input.isAdmin) return { allowed: false, reason: 'admin_required' };
    if (!input.reason || input.reason.trim().length < 3) return { allowed: false, reason: 'reason_required' };
    return { allowed: true, reason: 'admin_purge_audited' };
  }
  if (input.ownerId !== input.actorId && !input.isAdmin) return { allowed: false, reason: 'not_owner' };
  return { allowed: true, reason: 'owner_or_admin' };
}
