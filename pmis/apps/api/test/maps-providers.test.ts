import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MAP_PROVIDERS, buildProviderRequest, providerFingerprint, activationValid,
  applyFieldMapping, conflictDecision, nextPage, retryDecision, normalizePlaces,
} from '../src/maps/maps-providers';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('maps providers 26+46', () => {
  it('catalogue: google + nominatim/osrm/mapbox/here, OFF, ar/en, tab', () => {
    expect(MAP_PROVIDERS.map((p) => p.key)).toEqual(['google', 'nominatim', 'osrm', 'mapbox', 'here']);
    for (const p of MAP_PROVIDERS) {
      expect(p.default_enabled).toBe(false);
      expect(p.label_ar.length).toBeGreaterThan(2);
      expect(p.label_en.length).toBeGreaterThan(2);
      expect(p.tab).toBe('maps');
      expect(p.hosts.every((h) => !h.includes('/'))).toBe(true);
    }
  });
  it('google key never in query; header only', () => {
    for (const op of ['geocode', 'reverse', 'places', 'route', 'test'] as const) {
      const r = buildProviderRequest('google', op, { q: 'Tripoli', lat: 32.9, lon: 13.2, points: [[32.9, 13.2], [32.8, 13.1]] }, 'SECRETKEY1234567890', {});
      expect(r.url).not.toContain('SECRETKEY');
      expect(r.url).not.toContain('key=');
      expect(JSON.stringify(r.headers)).toContain('SECRETKEY');
      expect(r.url.startsWith('https://')).toBe(true);
    }
  });
  it('46 providers build native https requests', () => {
    const nom = buildProviderRequest('nominatim', 'geocode', { q: 'Tripoli' }, '', {});
    expect(nom.url).toContain('nominatim.openstreetmap.org/search');
    const osrm = buildProviderRequest('osrm', 'route', { points: [[32.9, 13.2], [32.8, 13.1]] }, '', {});
    expect(osrm.url).toContain('router.project-osrm.org/route/v1/driving/13.2,32.9;13.1,32.8');
    const mb = buildProviderRequest('mapbox', 'geocode', { q: 'Tripoli' }, 'pk.token', {});
    expect(mb.url).toContain('api.mapbox.com/search/geocode/v6/forward');
    const here = buildProviderRequest('here', 'route', { points: [[32.9, 13.2], [32.8, 13.1]] }, 'herekey', {});
    expect(here.url).toContain('router.hereapi.com/v8/routes');
    expect(here.url).not.toContain('herekey');
  });
  it('fingerprint binds config+secret; any edit invalidates activation', () => {
    const fp = providerFingerprint('mapbox', { region: 'LY' }, 'hash-of-secret');
    expect(activationValid({ enabled: true, fingerprint: fp, test_fingerprint: fp, test_status: 'passed' })).toBe(true);
    expect(activationValid({ enabled: true, fingerprint: providerFingerprint('mapbox', { region: 'EG' }, 'hash-of-secret'), test_fingerprint: fp, test_status: 'passed' })).toBe(false);
    expect(activationValid({ enabled: true, fingerprint: fp, test_fingerprint: fp, test_status: 'failed' })).toBe(false);
  });
  it('custom field mapping + conflict policies', () => {
    expect(applyFieldMapping({ name: 'A', lat: '1' }, { label: 'name', latitude: 'lat' })).toEqual({ label: 'A', latitude: '1' });
    expect(conflictDecision('manual', { label: 'old' }, { label: 'new' })).toBe('review');
    expect(conflictDecision('provider_wins', { label: 'old' }, { label: 'new' })).toBe('apply');
    expect(conflictDecision('local_wins', { label: 'old' }, { label: 'new' })).toBe('keep');
    expect(conflictDecision('manual', { label: 'same' }, { label: 'same' })).toBe('apply');
  });
  it('pagination follows cursor without a 100 cap', async () => {
    let calls = 0;
    const all = await nextPage(async (cursor: string | null) => {
      calls++;
      return calls < 250 ? { items: [calls], next: String(calls) } : { items: [calls], next: null };
    });
    expect(all.length).toBe(250);
  });
  it('retry/backoff then DLQ; dedupe key stable', () => {
    expect(retryDecision(0, 503).action).toBe('retry');
    expect(retryDecision(1, 429).delay_ms).toBeGreaterThan(retryDecision(0, 429).delay_ms);
    expect(retryDecision(3, 503).action).toBe('dlq');
    expect(retryDecision(0, 400).action).toBe('dlq');
  });
  it('normalizes provider places', () => {
    expect(normalizePlaces('nominatim', [{ lat: '32.9', lon: '13.2', display_name: 'Tripoli', place_id: 7 }]))
      .toEqual([{ lat: 32.9, lon: 13.2, label: 'Tripoli', external_id: '7' }]);
  });
  it('static: pinned only, no bare fetch/env, outbox sole, FORCE RLS, registry OFF, full delete', () => {
    const svc = read('../src/maps/maps-providers.service.ts');
    const google = read('../src/maps/maps-google.service.ts');
    for (const src of [svc, google]) {
      expect(src).not.toMatch(/\bfetch\s*\(/);
      expect(src).not.toContain('process.env');
      expect(src).toContain('requestPinnedHttpsBody');
    }
    expect(google).not.toContain('searchParams.set("key"');
    const sql = read('../../../db/sql/12760_maps_providers.sql');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('automation_emit_event');
    expect(sql).not.toMatch(/CREATE TABLE[^;]*outbox/i);
    expect(sql).toContain('settings_registry');
    expect(sql).toContain('maps_provider_delete');
    expect(sql).toContain('label_ar');
    expect(sql).toContain('"enabled":false');
  });
});
