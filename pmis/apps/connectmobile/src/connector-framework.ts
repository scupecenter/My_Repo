/** Connector framework mobile surface: per-tab counts/health from
 * GET /settings/integrations/connections/mobile-summary. No secret,
 * config or credential ever reaches the phone. */
export interface ConnectorTabSummary {
  id: number; key: string; label_en: string; label_ar: string;
  connectors: number; configured: number; enabled: number; failing: number;
}
export interface ConnectorMobileSummary {
  surface: 'connectmobile'; tabs: ConnectorTabSummary[];
  totals: { connectors: number; configured: number; enabled: number };
}
export const CONNECTOR_MOBILE_ROUTE = '/settings/integrations/connections/mobile-summary';
export const CONNECTOR_REPORT_ROUTE = '/settings/integrations/connections/report-center';
export const CONNECTOR_RELATIONS_ROUTE = '/settings/integrations/connections/relations';
export function connectorMobileHealth(s: ConnectorMobileSummary): { healthy: boolean; failing: number } {
  const failing = s.tabs.reduce((n, t) => n + t.failing, 0);
  return { healthy: failing === 0, failing };
}
