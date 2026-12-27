/**
 * Connect Mobile surface for packages 29/44/56 (OSS/NMS alarms, SNMP/Syslog
 * collector, native Kafka/MQTT bridge). Read-only status cards: the phone
 * shows connector state and unmapped alarms from the same API doors the
 * web Settings screen uses; enabling, secrets and Test stay admin-only on
 * the web screen. Everything is OFF by default server-side. There is no
 * parallel delivery queue: bridge publishes are synchronous server-side.
 */
export interface OmConnectorCard {
  key: 'om.oss_ingestion' | 'om.snmp_syslog' | 'om.kafka_mqtt_bridge';
  nameEn: string;
  nameAr: string;
  configPath: string;
  unmappedPath: string;
}
export const OM_CONNECTOR_CARDS: OmConnectorCard[] = [
  {
    key: 'om.oss_ingestion', nameEn: 'OSS/NMS alarms', nameAr: 'إنذارات OSS/NMS',
    configPath: '/om/operations/connector/config',
    unmappedPath: '/om/operations/connector/unmapped',
  },
  {
    key: 'om.snmp_syslog', nameEn: 'SNMP / Syslog collector', nameAr: 'جامع SNMP وSyslog',
    configPath: '/om/operations/connector/config',
    unmappedPath: '/om/operations/connector/unmapped',
  },
  {
    key: 'om.kafka_mqtt_bridge', nameEn: 'Kafka / MQTT bridge', nameAr: 'جسر Kafka وMQTT',
    configPath: '/om/operations/connector/config',
    unmappedPath: '/om/operations/connector/unmapped',
  },
];
export interface OmUnmappedSummary { total: number; critical: number; high: number }
export function summarizeOmUnmapped(
  rows: readonly { severity?: string }[],
): OmUnmappedSummary {
  const out: OmUnmappedSummary = { total: 0, critical: 0, high: 0 };
  for (const r of rows) {
    out.total += 1;
    if (r.severity === 'critical') out.critical += 1;
    else if (r.severity === 'high') out.high += 1;
  }
  return out;
}
export function omSeverityLabel(severity: string, lang: 'ar' | 'en'): string {
  const labels: Record<string, { ar: string; en: string }> = {
    critical: { ar: 'حرج', en: 'Critical' },
    high: { ar: 'عالٍ', en: 'High' },
    medium: { ar: 'متوسط', en: 'Medium' },
    low: { ar: 'منخفض', en: 'Low' },
  };
  return labels[severity]?.[lang] ?? severity;
}
export interface OmConnectorHomeCard extends OmConnectorCard {
  enabled: boolean;
  unmapped: OmUnmappedSummary;
  worstSeverityLabelAr: string;
  worstSeverityLabelEn: string;
}
/** Home cards for the phone: catalog + live enabled state + unmapped load. */
export function omConnectorHomeCards(
  config: Readonly<Record<string, { enabled?: boolean } | undefined>>,
  unmappedRows: readonly { severity?: string }[],
): OmConnectorHomeCard[] {
  const unmapped = summarizeOmUnmapped(unmappedRows);
  const worst = unmapped.critical > 0 ? 'critical' : unmapped.high > 0 ? 'high' : 'low';
  return OM_CONNECTOR_CARDS.map((card) => ({
    ...card,
    enabled: config[card.key]?.enabled === true,
    unmapped,
    worstSeverityLabelAr: omSeverityLabel(worst, 'ar'),
    worstSeverityLabelEn: omSeverityLabel(worst, 'en'),
  }));
}
