import { describe, expect, it } from 'vitest';
import { inGrace, moduleAllowed, seatState } from '../src/sales-readiness/license-entitlements.rules';

describe('license entitlements (9935)', () => {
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
  it('computes the expiry grace window', () => {
    const now = new Date('2026-12-12T00:00:00Z');
    expect(inGrace('2026-12-01T00:00:00Z', 30, now)).toBe(true);
    expect(inGrace('2026-10-01T00:00:00Z', 30, now)).toBe(false);
    expect(inGrace(null, 30, now)).toBe(false);
  });
});
