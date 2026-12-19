import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isPublicHttpsUrl, mapAlternativePutSchema } from '../src/maps/maps-google.schema';
import { parseNominatim, parseOsrmRoute } from '../src/maps/maps-google.service';

/** Migration 9994, contract 0.15.9994: the generic alternative maps provider. */
describe('alternative maps provider (0.15.9994)', () => {
  it('accepts only public https service addresses', () => {
    expect(isPublicHttpsUrl('https://nominatim.example.com')).toBe(true);
    expect(isPublicHttpsUrl('http://nominatim.example.com')).toBe(false);
    expect(isPublicHttpsUrl('https://localhost:8080')).toBe(false);
    expect(isPublicHttpsUrl('https://127.0.0.1')).toBe(false);
    expect(isPublicHttpsUrl('https://10.0.0.5')).toBe(false);
    expect(isPublicHttpsUrl('https://192.168.1.5')).toBe(false);
    expect(isPublicHttpsUrl('https://user:pass@maps.example.com')).toBe(false);
    expect(isPublicHttpsUrl('not a url')).toBe(false);
  });

  it('refuses enabling with no service address, and a key saved and cleared at once', () => {
    const base = {
      reason: 'Alternative provider setup', enabled: true, provider_name: 'Alt',
      geocode_base_url: '', route_base_url: '', tile_url_template: '',
      cap_monthly: 10000, hard_stop: true,
    };
    expect(mapAlternativePutSchema.safeParse(base).success).toBe(false);
    expect(mapAlternativePutSchema.safeParse({ ...base, geocode_base_url: 'https://nominatim.example.com' }).success).toBe(true);
    expect(mapAlternativePutSchema.safeParse({ ...base, enabled: false, key: 'secret-key-123', clear_key: true }).success).toBe(false);
    expect(mapAlternativePutSchema.safeParse({ ...base, geocode_base_url: 'https://127.0.0.1' }).success).toBe(false);
    expect(mapAlternativePutSchema.safeParse({ ...base, tile_url_template: 'https://tiles.example.com/{z}/{x}.png' }).success).toBe(false);
    expect(mapAlternativePutSchema.safeParse({ ...base, tile_url_template: 'https://tiles.example.com/{z}/{x}/{y}.png' }).success).toBe(true);
  });

  it('trims Nominatim and OSRM answers to the screen fields, dropping bad points', () => {
    const places = parseNominatim([
      { lat: '32.8966', lon: '13.1800', display_name: 'Tripoli, Libya', osm_type: 'node', osm_id: 123 },
      { lat: '999', lon: '0', display_name: 'Nowhere' },
      'junk',
    ], 'Tripoli');
    expect(places).toEqual([{ lat: 32.8966, lon: 13.18, label: 'Tripoli, Libya', place_id: 'N123' }]);
    expect(parseOsrmRoute({ routes: [{ distance: 1200, duration: 300 }] })).toEqual({ found: true, distance_m: 1200, duration_s: 300 });
    expect(parseOsrmRoute({ routes: [] })).toEqual({ found: false });
    expect(parseOsrmRoute(null)).toEqual({ found: false });
  });

  it('keeps the migration mirror byte-identical, sealed key and hard-stop door inside', () => {
    const a = readFileSync(new URL('../prisma/migrations/9994_maps_alternative_provider/migration.sql', import.meta.url));
    const b = readFileSync(new URL('../../../db/sql/9994_maps_alternative_provider.sql', import.meta.url));
    expect(a.equals(b)).toBe(true);
    const sql = a.toString('utf8');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('maps_alternative_usage_add');
    expect(sql).not.toMatch(/secret_enc text NOT NULL DEFAULT '[^']+'/);
  });
});
