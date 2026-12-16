import { describe, expect, it } from 'vitest';
import { inGrace, licenseModuleForPath, moduleAllowed, seatState } from '../src/sales-readiness/license-entitlements.rules';

describe('license entitlements (9966)', () => {
  it('reports seats and only refuses when enforcement is on', () => {
    expect(seatState(10, 12, false)).toEqual({ seats_remaining: 0, exceeded: true, allowed: true });
    expect(seatState(10, 12, true).allowed).toBe(false);
    expect(seatState(null, 500, true).allowed).toBe(true);
  });
  it('licenses every module on an empty list, exactly the named ones otherwise', () => {
    expect(moduleAllowed([], 'anything', true)).toBe(true);
    expect(moduleAllowed(['pmo'], 'pmo', true)).toBe(true);
    expect(moduleAllowed(['pmo'], 'connect', true)).toBe(false);
    expect(moduleAllowed(['pmo'], 'connect', false)).toBe(true);
  });
  it('maps every PMO and Connect feature route to its licensed module centrally', () => {
    for (const p of ['/pmo/exports', '/pmo-baseline/evm', '/pmo-business-cases', '/pmo-demands',
      '/pmo-features/x', '/pmo-finance/x', '/pmo-funding-scenarios', '/pmo-reports/x', '/pmo-wbs/x']) {
      expect(licenseModuleForPath(p)).toBe('pmo');
    }
    expect(licenseModuleForPath('/connect/threads')).toBe('connect');
    expect(licenseModuleForPath('/connect-mobile/devices')).toBe('connect');
    expect(licenseModuleForPath('/api/pmo/exports?x=1')).toBe('pmo');
    // The real request path carries the global api/v1 prefix (app.factory.ts):
    // the guard must judge the feature segment after it, never "v1" itself.
    expect(licenseModuleForPath('/api/v1/pmo/exports')).toBe('pmo');
    expect(licenseModuleForPath('/api/v1/pmo-reports/x?y=1')).toBe('pmo');
    expect(licenseModuleForPath('/api/v1/connect/threads')).toBe('connect');
    expect(licenseModuleForPath('/api/v1/connect-mobile/devices')).toBe('connect');
    // Core, settings, admin and the license door itself stay open under any license.
    for (const p of ['/settings/pmo-exports', '/settings/pmo-integration', '/pmo-integration/wiring',
      '/sales-readiness/license/import-signed', '/sales-readiness/protection/settings',
      '/admin/users', '/projects', '/me', '/health', '/',
      '/api/v1/settings/pmo-integration', '/api/v1/pmo-integration/wiring',
      '/api/v1/sales-readiness/license/import-signed', '/api/v1/projects', '/api/v1', '/api/v1/']) {
      expect(licenseModuleForPath(p)).toBeNull();
    }
  });
  it('computes the expiry grace window', () => {
    const now = new Date('2026-12-12T00:00:00Z');
    expect(inGrace('2026-12-01T00:00:00Z', 30, now)).toBe(true);
    expect(inGrace('2026-10-01T00:00:00Z', 30, now)).toBe(false);
    expect(inGrace(null, 30, now)).toBe(false);
  });
});
