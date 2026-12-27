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
