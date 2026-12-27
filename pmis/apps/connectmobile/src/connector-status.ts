/**
 * Mobile connector status (packages 2/3/4/51): read-only ar/en status for
 * Teams, Zoom, Google Meet and extra messaging (Discord, Mattermost,
 * Rocket.Chat, Webex, Jitsi, Viber, Signal). OFF by default; secrets and
 * activation proofs never reach the phone. The server surface is
 * GET /settings/integrations/external/extra-messaging/packages.
 */
export interface ConnectorMobileState { key: string; labelAr: string; labelEn: string; enabled: boolean; tab: 2; reportKey: string }
export const CONNECTOR_MOBILE_DEFAULTS: ConnectorMobileState[] = [
  { key: 'teams', labelAr: 'مايكروسوفت تيمز', labelEn: 'Microsoft Teams', enabled: false, tab: 2, reportKey: 'connector_teams' },
  { key: 'zoom', labelAr: 'زووم', labelEn: 'Zoom', enabled: false, tab: 2, reportKey: 'connector_zoom' },
  { key: 'google_meet', labelAr: 'جوجل ميت', labelEn: 'Google Meet', enabled: false, tab: 2, reportKey: 'connector_google_meet' },
  { key: 'extra_messaging', labelAr: 'قنوات مراسلة إضافية', labelEn: 'Extra messaging channels', enabled: false, tab: 2, reportKey: 'connector_extra_messaging' },
];
export const EXTRA_MESSAGING_MOBILE_PROVIDERS = [
  'discord', 'mattermost', 'rocket_chat', 'webex', 'jitsi', 'viber', 'signal',
] as const;
export function connectorMobileStatus(
  states: Record<string, { enabled?: unknown }>, lang: 'ar' | 'en',
): { key: string; label: string; enabled: boolean; tab: 2; reportKey: string }[] {
  return CONNECTOR_MOBILE_DEFAULTS.map((c) => ({
    key: c.key, label: lang === 'ar' ? c.labelAr : c.labelEn,
    enabled: states[c.key]?.enabled === true, tab: c.tab, reportKey: c.reportKey,
  }));
}
