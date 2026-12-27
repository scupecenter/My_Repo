/**
 * Mobile push status (packages 8/23/60): read-only ar/en status on central
 * catalogue tab 2. OFF by default; secrets/tokens never reach the phone.
 */
export interface PushMobileState { key: string; catalogId: string; tab: 2; labelAr: string; labelEn: string; enabled: boolean }
export const PUSH_MOBILE_DEFAULTS: PushMobileState[] = [
  { key: 'web', catalogId: 'push-notifications', tab: 2, labelAr: 'إشعارات الويب', labelEn: 'Web Push (VAPID)', enabled: false },
  { key: 'fcm', catalogId: 'fcm', tab: 2, labelAr: 'إشعارات فايربيس', labelEn: 'Firebase Cloud Messaging', enabled: false },
  { key: 'apns', catalogId: 'apns', tab: 2, labelAr: 'إشعارات آبل', labelEn: 'Apple Push (APNs)', enabled: false },
  { key: 'expo', catalogId: 'expo', tab: 2, labelAr: 'إشعارات إكسبو', labelEn: 'Expo notifications', enabled: false },
  { key: 'onesignal', catalogId: 'onesignal', tab: 2, labelAr: 'ون سيجنال', labelEn: 'OneSignal', enabled: false },
];
export function pushMobileStatus(states: Record<string, { enabled?: unknown }>, lang: 'ar' | 'en') {
  return PUSH_MOBILE_DEFAULTS.map((c) => ({
    key: c.key, catalogId: c.catalogId, tab: c.tab,
    label: lang === 'ar' ? c.labelAr : c.labelEn, enabled: states[c.key]?.enabled === true,
  }));
}
