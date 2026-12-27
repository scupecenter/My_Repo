import { describe, expect, it } from 'vitest';
import { OM_CONNECTOR_CARDS, omConnectorHomeCards, omSeverityLabel, summarizeOmUnmapped } from './om-connector.js';

describe('om connector mobile surface 29/44/56', () => {
  it('lists the three OFF-by-default connectors with bilingual names', () => {
    expect(OM_CONNECTOR_CARDS.map((c) => c.key)).toEqual([
      'om.oss_ingestion', 'om.snmp_syslog', 'om.kafka_mqtt_bridge',
    ]);
    for (const c of OM_CONNECTOR_CARDS) {
      expect(c.nameAr.length).toBeGreaterThan(0);
      expect(c.configPath).toContain('/om/operations/connector/');
      expect(c.unmappedPath).toContain('/om/operations/connector/');
    }
  });
  it('summarizes unmapped severities and labels them in both languages', () => {
    expect(summarizeOmUnmapped([
      { severity: 'critical' }, { severity: 'high' }, { severity: 'low' }, { severity: 'critical' },
    ])).toEqual({ total: 4, critical: 2, high: 1 });
    expect(omSeverityLabel('critical', 'ar')).toBe('حرج');
    expect(omSeverityLabel('high', 'en')).toBe('High');
  });
  it('home cards carry live enabled state and unmapped load', () => {
    const cards = omConnectorHomeCards(
      { 'om.oss_ingestion': { enabled: true } },
      [{ severity: 'critical' }],
    );
    expect(cards[0]?.enabled).toBe(true);
    expect(cards[1]?.enabled).toBe(false);
    expect(cards[0]?.unmapped).toEqual({ total: 1, critical: 1, high: 0 });
    expect(cards[0]?.worstSeverityLabelEn).toBe('Critical');
  });
});
