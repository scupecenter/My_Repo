/**
 * Mobile connector status (packages 2-6, 9, 51): read-only ar/en status for
 * Teams, Zoom, Google Meet, Slack, Custom, Webhooks and extra messaging.
 * OFF by default; secrets and activation proofs never reach the phone.
 */
export interface ConnectorMobileState { key: string; catalogId: string; tab: 2; labelAr: string; labelEn: string; enabled: boolean }
export const CONNECTOR_MOBILE_DEFAULTS: ConnectorMobileState[] = [
  { key: 'teams', catalogId: 'microsoft-teams', tab: 2, labelAr: 'مايكروسوفت تيمز', labelEn: 'Microsoft Teams', enabled: false },
  { key: 'zoom', catalogId: 'zoom', tab: 2, labelAr: 'زووم', labelEn: 'Zoom', enabled: false },
  { key: 'google_meet', catalogId: 'google-meet', tab: 2, labelAr: 'جوجل ميت', labelEn: 'Google Meet', enabled: false },
  { key: 'slack', catalogId: 'slack', tab: 2, labelAr: 'سلاك', labelEn: 'Slack', enabled: false },
  { key: 'custom', catalogId: 'custom-channel', tab: 2, labelAr: 'قناة مخصصة', labelEn: 'Custom channel', enabled: false },
  { key: 'webhooks', catalogId: 'webhooks', tab: 2, labelAr: 'خطافات الويب', labelEn: 'Webhooks', enabled: false },
  { key: 'extra_messaging', catalogId: 'extra-messaging', tab: 2, labelAr: 'قنوات مراسلة إضافية', labelEn: 'Extra messaging channels', enabled: false },
];
export function connectorMobileStatus(
  states: Record<string, { enabled?: unknown }>, lang: 'ar' | 'en',
): { key: string; catalogId: string; tab: 2; label: string; enabled: boolean }[] {
  return CONNECTOR_MOBILE_DEFAULTS.map((c) => ({
    key: c.key, catalogId: c.catalogId, tab: c.tab, label: lang === 'ar' ? c.labelAr : c.labelEn,
    enabled: states[c.key]?.enabled === true,
  }));
}
