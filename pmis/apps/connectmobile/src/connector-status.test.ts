import { describe, expect, it } from 'vitest';
import { connectorMobileStatus, CONNECTOR_MOBILE_DEFAULTS } from './connector-status';
describe('connector mobile status', () => {
  it('packages 6/9 OFF by default, ar/en labels, no secret fields', () => {
    expect(CONNECTOR_MOBILE_DEFAULTS.map((c) => c.key)).toEqual(['custom', 'webhooks']);
    expect(CONNECTOR_MOBILE_DEFAULTS.every((c) => !c.enabled)).toBe(true);
    const ar = connectorMobileStatus({ custom: { enabled: true } }, 'ar');
    expect(ar.find((c) => c.key === 'custom')).toEqual(
      { key: 'custom', catalogId: 'custom-channel', tab: 2, label: 'قناة مخصصة', enabled: true });
    expect(JSON.stringify(ar)).not.toMatch(/secret|token|proof/i);
  });
});
