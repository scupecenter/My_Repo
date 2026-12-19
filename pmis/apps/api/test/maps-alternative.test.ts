import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isPublicHttpsUrl, isPublicIpAddress, mapAlternativePutSchema, mapAlternativeTestSchema } from '../src/maps/maps-google.schema';
import { hasTileMagic, parseNominatim, parseOsrmRoute, resolveAltTestKey, tileContentType } from '../src/maps/maps-google.service';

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
    // non-global ranges the lexical check must also refuse
    expect(isPublicHttpsUrl('https://100.64.0.1')).toBe(false);
    expect(isPublicHttpsUrl('https://169.254.169.254')).toBe(false);
    expect(isPublicHttpsUrl('https://192.0.2.1')).toBe(false);
    expect(isPublicHttpsUrl('https://198.18.0.1')).toBe(false);
    expect(isPublicHttpsUrl('https://224.0.0.1')).toBe(false);
    expect(isPublicHttpsUrl('https://[::1]')).toBe(false);
    expect(isPublicHttpsUrl('https://[fe80::1]')).toBe(false);
    expect(isPublicHttpsUrl('https://[::ffff:127.0.0.1]')).toBe(false);
    expect(isPublicHttpsUrl('https://[2606:4700:4700::1111]')).toBe(true);
  });

  it('classifies addresses for the pinned fetch and sniffs the tile picture type', () => {
    expect(isPublicIpAddress('8.8.8.8')).toBe(true);
    expect(isPublicIpAddress('10.0.0.5')).toBe(false);
    expect(isPublicIpAddress('172.31.255.255')).toBe(false);
    expect(isPublicIpAddress('172.32.0.1')).toBe(true);
    expect(isPublicIpAddress('::ffff:10.0.0.5')).toBe(false);
    expect(isPublicIpAddress('2001:db8::1')).toBe(false);
    expect(isPublicIpAddress('2606:4700:4700::1111')).toBe(true);
    expect(tileContentType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(tileContentType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(tileContentType(Buffer.from('RIFFxxxxWEBP', 'ascii'))).toBe('image/webp');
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
    expect(parseOsrmRoute({ routes: [{ distance: 1200, duration: 300 }] })).toEqual({ found: true, distance_m: 1200, duration_s: 300, geometry: undefined });
    // the overview geometry (GeoJSON [lon, lat]) becomes the drawn road line; bad points drop
    expect(parseOsrmRoute({ routes: [{ distance: 1200, duration: 300, geometry: { type: 'LineString', coordinates: [[13.2, 32.9], [999, 0], [13.21, 32.91]] } }] }))
      .toEqual({ found: true, distance_m: 1200, duration_s: 300, geometry: [{ lat: 32.9, lon: 13.2 }, { lat: 32.91, lon: 13.21 }] });
    expect(parseOsrmRoute({ routes: [] })).toEqual({ found: false });
    expect(parseOsrmRoute(null)).toEqual({ found: false });
  });

  it('the connection test accepts every service address and refuses private ones', () => {
    expect(mapAlternativeTestSchema.safeParse({ geocode_base_url: 'https://nominatim.example.com', route_base_url: 'https://router.example.com', tile_url_template: 'https://tiles.example.com/{z}/{x}/{y}.png' }).success).toBe(true);
    expect(mapAlternativeTestSchema.safeParse({ route_base_url: 'https://127.0.0.1' }).success).toBe(false);
    expect(mapAlternativeTestSchema.safeParse({ tile_url_template: 'https://tiles.example.com/{z}/{x}.png' }).success).toBe(false);
    expect(mapAlternativeTestSchema.safeParse({}).success).toBe(true); // stored configuration
  });

  it('never steers the stored sealed key to a different entered address in the test', () => {
    const stored = 'https://nominatim.example.com';
    expect(resolveAltTestKey(undefined, undefined, stored, 'sealed')).toBe('sealed');
    expect(resolveAltTestKey(undefined, stored, stored, 'sealed')).toBe('sealed');
    expect(resolveAltTestKey(undefined, `${stored}/`, stored, 'sealed')).toBe('sealed');
    expect(resolveAltTestKey(undefined, 'https://attacker.example.com', stored, 'sealed')).toBeNull();
    expect(resolveAltTestKey('entered-key', 'https://attacker.example.com', stored, 'sealed')).toBe('entered-key');
    expect(resolveAltTestKey(undefined, 'https://tiles.example.com/{z}/{x}/{y}.png', '', 'sealed')).toBeNull();
  });

  it('a tile answer must really be a picture, never an HTML error page with 200', () => {
    expect(hasTileMagic(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    expect(hasTileMagic(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(hasTileMagic(Buffer.from('<!doctype html><title>error</title>', 'ascii'))).toBe(false);
    expect(hasTileMagic(Buffer.alloc(0))).toBe(false);
  });

  it('keeps the migration mirror byte-identical, sealed key and hard-stop door inside', () => {
    const a = readFileSync(new URL('../prisma/migrations/9994_maps_alternative_provider/migration.sql', import.meta.url));
    const b = readFileSync(new URL('../../../db/sql/9994_maps_alternative_provider.sql', import.meta.url));
    expect(a.equals(b)).toBe(true);
    const sql = a.toString('utf8');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('maps_alternative_usage_add');
    expect(sql).not.toMatch(/secret_enc text NOT NULL DEFAULT '[^']+'/);
    // a 200-character key seals to a 304-character envelope; the door must accept it
    expect(sql).toContain("'^v1:[A-Za-z0-9_-]{20,400}$'");
  });
});
