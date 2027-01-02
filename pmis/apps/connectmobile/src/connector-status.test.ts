import { describe, expect, it } from 'vitest';
import { connectorMobileStatus, CONNECTOR_MOBILE_DEFAULTS } from './connector-status';
import * as pkg from './index';
describe('connector mobile status', () => {
  it('packages 6/9 OFF by default, ar/en labels, no secret fields', () => {
    expect(CONNECTOR_MOBILE_DEFAULTS.map((c) => c.key)).toEqual(['custom', 'webhooks']);
    expect(CONNECTOR_MOBILE_DEFAULTS.every((c) => !c.enabled)).toBe(true);
    const ar = connectorMobileStatus({ custom: { enabled: true } }, 'ar');
    expect(ar.find((c) => c.key === 'custom')).toEqual(
      { key: 'custom', catalogId: 'custom-channel', tab: 2, label: 'قناة مخصصة', enabled: true });
    expect(JSON.stringify(ar)).not.toMatch(/secret|token|proof/i);
  });
  it('is not a package export: the shell screen decision is the only consumer', () => {
    expect('connectorMobileStatus' in pkg).toBe(false);
    expect('CONNECTOR_MOBILE_DEFAULTS' in pkg).toBe(false);
    expect(typeof pkg.homeScreenFor).toBe('function');
  });
});
