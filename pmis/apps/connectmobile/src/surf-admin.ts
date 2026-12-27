/**
 * SURF-09 / SURF-10 — Connect Mobile admin surface and out-of-scope notices.
 *
 * SURF-09: devices, sessions, offline/data limits, notifications, device
 * wipe and permission policies are administered from one surface, gated by
 * permission and privacy. SURF-10: every surface declares what it does not
 * do, at the point of use, with a safe alternative — no silence and no
 * dummy buttons.
 */
import { mailProviderCard, type MailProviderCard } from './mail-provider.js';

export type MobileAdminAction =
  | 'list_devices'
  | 'revoke_session'
  | 'set_offline_limits'
  | 'set_notification_policy'
  | 'wipe_device'
  | 'set_permission_policy';

const ADMIN_PERMISSIONS: Record<MobileAdminAction, string> = {
  list_devices: 'connectmobile.admin.devices.read',
  revoke_session: 'connectmobile.admin.sessions.revoke',
  set_offline_limits: 'connectmobile.admin.limits.write',
  set_notification_policy: 'connectmobile.admin.notifications.write',
  wipe_device: 'connectmobile.admin.devices.wipe',
  set_permission_policy: 'connectmobile.admin.permissions.write',
};

export interface MobileAdminVerdict {
  allowed: boolean;
  reason?: 'no_permission' | 'wipe_requires_confirmation' | 'cannot_wipe_own_active_device_without_reauth';
  /** Package 7 mail card, present only on an allowed notification-policy gate with a status read. */
  mailCard?: MailProviderCard | null;
  /** Admin views show device/session metadata, never record content. */
  exposesRecordContent: false;
  auditRequired: true;
}

/** SURF-09 gate for every Connect Mobile admin action. */
export function mobileAdminGate(input: {
  action: MobileAdminAction;
  userPermissions: string[];
  confirmed: boolean;
  targetIsOwnActiveDevice?: boolean;
  reauthenticated?: boolean;
  /** Raw mail-provider status read; shaped into the admin card when the gate allows it. */
  mailStatusRaw?: unknown;
}): MobileAdminVerdict {
  const base = { exposesRecordContent: false as const, auditRequired: true as const };
  if (!input.userPermissions.includes(ADMIN_PERMISSIONS[input.action])) {
    return { ...base, allowed: false, reason: 'no_permission' };
  }
  if (input.action === 'wipe_device') {
    if (!input.confirmed) return { ...base, allowed: false, reason: 'wipe_requires_confirmation' };
    if (input.targetIsOwnActiveDevice && !input.reauthenticated) {
      return { ...base, allowed: false, reason: 'cannot_wipe_own_active_device_without_reauth' };
    }
  }
  if (input.action === 'set_notification_policy' && input.mailStatusRaw !== undefined) {
    return { ...base, allowed: true, mailCard: mobileAdminMailCard(input.mailStatusRaw, input.userPermissions) };
  }
  return { ...base, allowed: true };
}

export interface MobileAdminLimits {
  maxOfflineMb: number;
  maxQueuedItems: number;
  maxPhotoMb: number;
  /** Highly sensitive data is never stored locally outside an approved
   *  encrypted policy (MOB-12, enforced here at the admin surface). */
  highlySensitiveLocalStorage: 'forbidden' | 'encrypted_policy_only';
}

export function validateMobileAdminLimits(limits: MobileAdminLimits): {
  ok: boolean;
  violations: string[];
} {
  const violations: string[] = [];
  if (!(limits.maxOfflineMb > 0 && limits.maxOfflineMb <= 2048)) violations.push('maxOfflineMb_out_of_range');
  if (!(limits.maxQueuedItems > 0 && limits.maxQueuedItems <= 1000)) violations.push('maxQueuedItems_out_of_range');
  if (!(limits.maxPhotoMb > 0 && limits.maxPhotoMb <= 50)) violations.push('maxPhotoMb_out_of_range');
  return { ok: violations.length === 0, violations };
}

export interface OutOfScopeNotice {
  surface: string;
  /** What this surface does not do, shown at the point of use. */
  notDoneAr: string;
  notDoneEn: string;
  /** The safe alternative the user is guided to. */
  alternativeAr: string;
  alternativeEn: string;
  alternativeRoute: string;
}

/** SURF-10 registry: out-of-scope is declared, never a dead button. */
export const OUT_OF_SCOPE_NOTICES: OutOfScopeNotice[] = [
  {
    surface: 'connectmobile.automation',
    notDoneAr: 'إنشاء أوتوميشن معقد لا يتم من الموبايل',
    notDoneEn: 'Complex automation authoring is not done on mobile',
    alternativeAr: 'أكمل على الويب بنفس الجلسة المحفوظة',
    alternativeEn: 'Continue on web with the same saved session',
    alternativeRoute: '/automation',
  },
  {
    surface: 'connectmobile.ai',
    notDoneAr: 'لا حذف سجلات عبر AI ولا تعديل بيانات صامت',
    notDoneEn: 'AI never deletes records and never edits data silently',
    alternativeAr: 'اقترح تعديلًا بمعاينة Diff وموافقة',
    alternativeEn: 'Propose an edit with Diff preview and approval',
    alternativeRoute: '/ask',
  },
  {
    surface: 'connectmobile.admin',
    notDoneAr: 'سطح الإدارة لا يعرض محتوى السجلات',
    notDoneEn: 'The admin surface does not show record content',
    alternativeAr: 'افتح السجل من مركزه بصلاحيتك',
    alternativeEn: 'Open the record from its centre with your permission',
    alternativeRoute: '/connectmobile/admin',
  },
  {
    surface: 'connectmobile.reports',
    notDoneAr: 'اعتماد تقرير لا يعتمد تعديل البيانات',
    notDoneEn: 'Approving a report does not approve data edits',
    alternativeAr: 'اعتماد البيانات مسار منفصل بDiff ومدقق',
    alternativeEn: 'Data approval is a separate Diff + checker path',
    alternativeRoute: '/reports',
  },
];

export function outOfScopeNotice(surface: string): OutOfScopeNotice | null {
  return OUT_OF_SCOPE_NOTICES.find((n) => n.surface === surface) ?? null;
}

/** Every registered surface must declare its limit and a real alternative. */
export function outOfScopeCoverage(surfaces: string[]): { covered: string[]; missing: string[] } {
  const covered = surfaces.filter((s) => outOfScopeNotice(s) !== null);
  const missing = surfaces.filter((s) => outOfScopeNotice(s) === null);
  return { covered, missing };
}

/**
 * Package 7 on the mobile admin surface: the mail provider card (provider,
 * state and 24h counts only, never a key or recipient) is shown only to a
 * holder of the notification-policy permission; everyone else gets no card.
 */
export function mobileAdminMailCard(
  raw: unknown,
  userPermissions: string[],
): MailProviderCard | null {
  if (!userPermissions.includes(ADMIN_PERMISSIONS.set_notification_policy)) return null;
  return mailProviderCard(raw);
}
