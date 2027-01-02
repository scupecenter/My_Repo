import { describe, expect, it } from 'vitest';
import { place } from './tileMapCluster';
import type { MapMark } from './siteMap';

const mk = (id: string, lat: number, lon: number, colour = '#0a0', late = false) => ({ site: { id, site_code: id, latitude: lat, longitude: lon, late }, colour, category: 'c' }) as unknown as MapMark;
const size = { width: 800, height: 520 };

describe('place (pin clustering)', () => {
  const near = [mk('a', 32.8872, 13.1913), mk('b', 32.8875, 13.1915, '#0a0', true), mk('c', 32.8873, 13.1912, '#d00')];
  it('groups close sites at a low zoom: a count, the majority colour and the late count', () => {
    const r = place(near, { lat: 32.8872, lon: 13.1913, zoom: 8 }, size);
    expect(r).toHaveLength(1);
    const c = r[0]!;
    expect(c.kind).toBe('cluster');
    if (c.kind === 'cluster') { expect(c.cluster.marks).toHaveLength(3); expect(c.cluster.colour).toBe('#0a0'); expect(c.cluster.late).toBe(1); }
  });
  it('keeps every site a pin from the cluster zoom on', () => {
    const r = place(near, { lat: 32.8872, lon: 13.1913, zoom: 12 }, size);
    expect(r.map((p) => p.kind)).toEqual(['pin', 'pin', 'pin']);
  });
  it('keeps a lone site a pin and drops sites far off screen', () => {
    const r = place([mk('a', 32.8872, 13.1913), mk('z', 20, 25)], { lat: 32.8872, lon: 13.1913, zoom: 8 }, size);
    expect(r).toHaveLength(1);
    expect(r[0]!.kind).toBe('pin');
  });
});
