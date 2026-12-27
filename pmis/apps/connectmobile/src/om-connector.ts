/**
 * Connect Mobile surface for packages 29/44/56 (OSS/NMS alarms, SNMP/Syslog
 * collector, native Kafka/MQTT bridge). Read-only status cards: the phone
 * shows unmapped alarms and bridge deliveries from the same API doors the
 * web Settings screen uses; enabling, secrets and Test stay admin-only on
 * the web screen. Everything is OFF by default server-side.
 */
export interface OmConnectorCard {
  key: 'om.oss_ingestion' | 'om.snmp_syslog' | 'om.kafka_mqtt_bridge';
  nameEn: string;
  nameAr: string;
  configPath: string;
  unmappedPath: string;
  deliveriesPath: string;
}
export const OM_CONNECTOR_CARDS: OmConnectorCard[] = [
  {
    key: 'om.oss_ingestion', nameEn: 'OSS/NMS alarms', nameAr: 'إنذارات OSS/NMS',
    configPath: '/om/operations/connector/config',
    unmappedPath: '/om/operations/connector/unmapped',
    deliveriesPath: '/om/operations/connector/deliveries',
  },
  {
    key: 'om.snmp_syslog', nameEn: 'SNMP / Syslog collector', nameAr: 'جامع SNMP وSyslog',
    configPath: '/om/operations/connector/config',
    unmappedPath: '/om/operations/connector/unmapped',
    deliveriesPath: '/om/operations/connector/deliveries',
  },
  {
    key: 'om.kafka_mqtt_bridge', nameEn: 'Kafka / MQTT bridge', nameAr: 'جسر Kafka وMQTT',
    configPath: '/om/operations/connector/config',
    unmappedPath: '/om/operations/connector/unmapped',
    deliveriesPath: '/om/operations/connector/deliveries',
  },
];
export interface OmDeliverySummary { pending: number; delivered: number; dead: number }
export function summarizeOmDeliveries(
  rows: readonly { status?: string }[],
): OmDeliverySummary {
  const out: OmDeliverySummary = { pending: 0, delivered: 0, dead: 0 };
  for (const r of rows) {
    if (r.status === 'pending') out.pending += 1;
    else if (r.status === 'delivered') out.delivered += 1;
    else if (r.status === 'dead') out.dead += 1;
  }
  return out;
}
export function omDeliveryStatusLabel(status: string, lang: 'ar' | 'en'): string {
  const labels: Record<string, { ar: string; en: string }> = {
    pending: { ar: 'قيد الانتظار', en: 'Pending' },
    delivered: { ar: 'تم التسليم', en: 'Delivered' },
    dead: { ar: 'فشل نهائي', en: 'Dead letter' },
  };
  return labels[status]?.[lang] ?? status;
}
