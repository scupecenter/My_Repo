/**
 * Mobile connector status (packages 2-6, 9, 51): read-only ar/en status for
 * Teams, Zoom, Google Meet, Slack, Custom, Webhooks and extra messaging.
 * OFF by default; secrets and activation proofs never reach the phone.
 */
export interface ConnectorMobileState { key: string; labelAr: string; labelEn: string; enabled: boolean }
export const CONNECTOR_MOBILE_DEFAULTS: ConnectorMobileState[] = [
  { key: 'teams', labelAr: 'مايكروسوفت تيمز', labelEn: 'Microsoft Teams', enabled: false },
  { key: 'zoom', labelAr: 'زووم', labelEn: 'Zoom', enabled: false },
  { key: 'google_meet', labelAr: 'جوجل ميت', labelEn: 'Google Meet', enabled: false },
  { key: 'slack', labelAr: 'سلاك', labelEn: 'Slack', enabled: false },
  { key: 'custom', labelAr: 'قناة مخصصة', labelEn: 'Custom channel', enabled: false },
  { key: 'webhooks', labelAr: 'خطافات الويب', labelEn: 'Webhooks', enabled: false },
  { key: 'extra_messaging', labelAr: 'قنوات مراسلة إضافية', labelEn: 'Extra messaging channels', enabled: false },
];
export function connectorMobileStatus(
  states: Record<string, { enabled?: unknown }>, lang: 'ar' | 'en',
): { key: string; label: string; enabled: boolean }[] {
  return CONNECTOR_MOBILE_DEFAULTS.map((c) => ({
    key: c.key, label: lang === 'ar' ? c.labelAr : c.labelEn,
    enabled: states[c.key]?.enabled === true,
  }));
}

/** Package 5 mobile summary door: state only, secrets never reach the phone.
 *  The shell's authenticated transport performs the GET described here;
 *  loadSlackMobileSummary is the one caller shaping the answer for display. */
const SLACK_MOBILE_SUMMARY = {
  method: 'GET', path: '/settings/integrations/external/slack/mobile-summary',
  tab: 2, secretsOnDevice: false,
} as const;
type SlackMobileSummaryInput = {
  items?: { key?: unknown; label?: unknown; enabled?: unknown }[];
};
function slackMobileSummaryView(
  input: SlackMobileSummaryInput, lang: 'ar' | 'en',
): { key: 'slack'; label: string; enabled: boolean } {
  const row = (input.items ?? []).find((i) => i.key === 'slack');
  return { key: 'slack',
    label: typeof row?.label === 'string' ? row.label : (lang === 'ar' ? 'سلاك' : 'Slack'),
    enabled: row?.enabled === true };
}
export async function loadSlackMobileSummary(
  fetchJson: (req: typeof SLACK_MOBILE_SUMMARY) => Promise<SlackMobileSummaryInput>,
  lang: 'ar' | 'en',
): Promise<{ key: 'slack'; label: string; enabled: boolean }> {
  return slackMobileSummaryView(await fetchJson(SLACK_MOBILE_SUMMARY), lang);
}
