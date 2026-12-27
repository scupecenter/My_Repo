import { describe, expect, it } from 'vitest';
import { SCAN_CONNECTOR_CARDS, scanStatusLabel, summarizeScanDeliveries } from './scan-connectors.js';

describe('scan connector mobile surface 30/58', () => {
  it('lists both connectors bilingually', () => {
    expect(SCAN_CONNECTOR_CARDS.map((c) => c.key)).toEqual([
      'documents.scan_connectors', 'documents.virustotal_icap',
    ]);
    for (const c of SCAN_CONNECTOR_CARDS) expect(c.nameAr.length).toBeGreaterThan(0);
  });
  it('never labels an unknown/unscanned state clean', () => {
    expect(scanStatusLabel('unknown', 'en')).toBe('Pending rescan');
    expect(scanStatusLabel('infected', 'ar')).toBe('مصاب');
    expect(summarizeScanDeliveries([{ status: 'dead' }, { status: 'pending' }]))
      .toEqual({ pending: 1, delivered: 0, dead: 1 });
  });
});
