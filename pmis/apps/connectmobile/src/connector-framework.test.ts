import { describe, expect, it } from 'vitest';
import { connectorMobileHealth } from './connector-framework';
describe('connector mobile summary', () => {
  it('aggregates failing tabs without secrets', () => {
    const r = connectorMobileHealth({ surface: 'connectmobile',
      tabs: [{ id: 1, key: 'a', label_en: 'A', label_ar: 'أ', connectors: 2, configured: 1, enabled: 1, failing: 1 }],
      totals: { connectors: 2, configured: 1, enabled: 1 } });
    expect(r).toEqual({ healthy: false, failing: 1 });
  });
});
