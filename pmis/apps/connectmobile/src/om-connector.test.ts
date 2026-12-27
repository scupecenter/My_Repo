import { describe, expect, it } from 'vitest';
import { OM_CONNECTOR_CARDS, omDeliveryStatusLabel, summarizeOmDeliveries } from './om-connector.js';

describe('om connector mobile surface 29/44/56', () => {
  it('lists the three OFF-by-default connectors with bilingual names', () => {
    expect(OM_CONNECTOR_CARDS.map((c) => c.key)).toEqual([
      'om.oss_ingestion', 'om.snmp_syslog', 'om.kafka_mqtt_bridge',
    ]);
    for (const c of OM_CONNECTOR_CARDS) {
      expect(c.nameAr.length).toBeGreaterThan(0);
      expect(c.configPath).toContain('/om/operations/connector/');
    }
  });
  it('summarizes delivery states and labels them in both languages', () => {
    expect(summarizeOmDeliveries([
      { status: 'pending' }, { status: 'dead' }, { status: 'delivered' }, { status: 'dead' },
    ])).toEqual({ pending: 1, delivered: 1, dead: 2 });
    expect(omDeliveryStatusLabel('dead', 'ar')).toBe('فشل نهائي');
    expect(omDeliveryStatusLabel('pending', 'en')).toBe('Pending');
  });
});
