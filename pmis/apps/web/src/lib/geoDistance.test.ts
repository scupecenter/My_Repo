import { describe, expect, it } from 'vitest';
import { distanceKm, formatDistance, nearestFirst } from './geoDistance';

describe('distance for Field mode (N-099)', () => {
  it('measures the great-circle distance', () => {
    expect(distanceKm({ lat: 32.8872, lon: 13.1913 }, { lat: 32.8872, lon: 13.1913 })).toBe(0);
    // one degree of latitude is about 111 km
    expect(Math.round(distanceKm({ lat: 30, lon: 15 }, { lat: 31, lon: 15 }))).toBe(111);
  });
  it('writes it in the chosen unit', () => {
    expect(formatDistance(0.85, 'km')).toBe('850 m');
    expect(formatDistance(3.24, 'km')).toBe('3.2 km');
    expect(formatDistance(42.4, 'km')).toBe('42 km');
    expect(formatDistance(16.09344, 'mi')).toBe('10 mi');
    expect(formatDistance(2, 'mi')).toBe('1.2 mi');
  });
  it('lists the nearest first and keeps sites without coordinates last', () => {
    const sites = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
    const r = nearestFirst(sites, { a: { lat: 31, lon: 15 }, b: { lat: 30.1, lon: 15 }, c: null }, { lat: 30, lon: 15 });
    expect(r.map((s) => s.id)).toEqual(['b', 'a', 'c', 'd']);
    expect(r[0]!.km).toBeGreaterThan(0);
    expect(r[2]!.km).toBeNull();
  });
});
