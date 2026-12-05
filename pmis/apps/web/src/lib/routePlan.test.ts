import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTE_LINK, km, moveStop, nearestOrder, routeKm, routeLink, ROUTE_LINK_MAX, type Stop } from './routePlan';

const st = (id: string, lat: number | null, lon: number | null): Stop => ({ id, site_code: id, name: id, name_ar: null, region_id: 1, latitude: lat, longitude: lon });

describe('route planner rules (N-081)', () => {
  it('measures km on the great circle (Region 1 to Point 2 is about 190 km)', () => {
    expect(km({ latitude: 32.8872, longitude: 13.1913 }, { latitude: 32.3754, longitude: 15.0925 })).toBeGreaterThan(180);
    expect(km({ latitude: 32.8872, longitude: 13.1913 }, { latitude: 32.3754, longitude: 15.0925 })).toBeLessThan(200);
    expect(km({ latitude: 1, longitude: 1 }, { latitude: 1, longitude: 1 })).toBe(0);
  });

  it('orders nearest next and keeps the first stop; stops without coordinates go last; fewer than three are unchanged', () => {
    const a = st('A', 0, 0), b = st('B', 0, 3), c = st('C', 0, 1), d = st('D', 0, 2), x = st('X', null, null);
    expect(nearestOrder([a, b, c, d, x]).map((s) => s.id)).toEqual(['A', 'C', 'D', 'B', 'X']);
    expect(nearestOrder([a, b]).map((s) => s.id)).toEqual(['A', 'B']);
    expect(routeKm([a, c, d, b, x])).toBeCloseTo(km({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 3 }), 0);
  });

  it('moves a stop and stops at the ends', () => {
    expect(moveStop([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(moveStop([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(moveStop([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
  });

  it('builds the link from the default or the setting; needs two stops with coordinates and an https template with {points}; caps the stops', () => {
    const a = st('A', 32.5, 13.5), b = st('B', 33, 14);
    expect(routeLink([a], '')).toBeNull();
    expect(routeLink([a, st('X', null, null)], '')).toBeNull();
    expect(routeLink([a, b], '')).toBe(DEFAULT_ROUTE_LINK.replace('{points}', '32.500000,13.500000/33.000000,14.000000'));
    expect(routeLink([a, b], 'https://maps.example.org/route?p={points}')).toBe('https://maps.example.org/route?p=32.500000,13.500000/33.000000,14.000000');
    expect(routeLink([a, b], 'http://maps.example.org/{points}')).toBeNull();
    expect(routeLink([a, b], 'https://maps.example.org/')).toBeNull();
    const many = Array.from({ length: ROUTE_LINK_MAX + 3 }, (_, i) => st(`S${i}`, 30 + i / 10, 13));
    expect((routeLink(many, '') ?? '').split('/').length - 5).toBe(ROUTE_LINK_MAX);
  });
});
