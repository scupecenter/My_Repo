import { describe, expect, it } from 'vitest';
import { omConnectorHomeCards } from './om-connector.js';

describe('om connector mobile surface 29/44/56', () => {
  it('lists the three OFF-by-default connectors with bilingual names', () => {
    const cards = omConnectorHomeCards({}, []);
    expect(cards.map((c) => c.key)).toEqual([
      'om.oss_ingestion', 'om.snmp_syslog', 'om.kafka_mqtt_bridge',
    ]);
    for (const c of cards) {
      expect(c.nameAr.length).toBeGreaterThan(0);
      expect(c.configPath).toContain('/om/operations/connector/');
      expect(c.unmappedPath).toContain('/om/operations/connector/');
    }
  });
  it('summarizes unmapped severities and labels them in both languages', () => {
    const cards = omConnectorHomeCards({}, [
      { severity: 'critical' }, { severity: 'high' }, { severity: 'low' }, { severity: 'critical' },
    ]);
    expect(cards[0]?.unmapped).toEqual({ total: 4, critical: 2, high: 1 });
    expect(cards[0]?.worstSeverityLabelAr).toBe('حرج');
    expect(cards[0]?.worstSeverityLabelEn).toBe('Critical');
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
