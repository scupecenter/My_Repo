import { describe, expect, it } from 'vitest';
import { co2eKg, esgScore, nextMaintenance, warrantyExpiring } from '../src/contract-lifecycle/site-esg-asset.rules';
describe('site ESG and asset lifecycle pack (10948)', () => {
  it('computes CO2e from the configured factors and the ESG score', () => {
    expect(co2eKg(100, 1000)).toBe(768);
    expect(esgScore({ gridKwh: 1000, solarKwh: 1000, wasteKg: 100, recycledKg: 50, permitStatus: 'valid', communityIncidents: 0 })).toBe(65);
    expect(esgScore({ gridKwh: 0, solarKwh: 100, wasteKg: 10, recycledKg: 10, permitStatus: 'valid', communityIncidents: 0 })).toBe(100);
  });
  it('derives next maintenance and warranty expiry from the alert days', () => {
    expect(nextMaintenance('2026-10-01', 90)).toBe('2026-12-30');
    expect(nextMaintenance(null, 90)).toBeNull();
    expect(warrantyExpiring('2027-01-01', '2026-12-13', 60)).toBe(true);
    expect(warrantyExpiring('2027-06-01', '2026-12-13', 60)).toBe(false);
  });
});
