/**
 * Mobile connector status (packages 6 Custom / 9 Webhooks): read-only
 * ar/en status.
 * OFF by default; secrets and activation proofs never reach the phone.
 */
export interface ConnectorMobileState { key: string; catalogId: string; tab: 2; labelAr: string; labelEn: string; enabled: boolean }
export const CONNECTOR_MOBILE_DEFAULTS: ConnectorMobileState[] = [
  { key: 'custom', catalogId: 'custom-channel', tab: 2, labelAr: 'قناة مخصصة', labelEn: 'Custom channel', enabled: false },
  { key: 'webhooks', catalogId: 'webhooks', tab: 2, labelAr: 'خطافات الويب', labelEn: 'Webhooks', enabled: false },
];
export function connectorMobileStatus(
  states: Record<string, { enabled?: unknown }>, lang: 'ar' | 'en',
): { key: string; catalogId: string; tab: 2; label: string; enabled: boolean }[] {
  return CONNECTOR_MOBILE_DEFAULTS.map((c) => ({
    key: c.key, catalogId: c.catalogId, tab: c.tab, label: lang === 'ar' ? c.labelAr : c.labelEn,
    enabled: states[c.key]?.enabled === true,
  }));
}
