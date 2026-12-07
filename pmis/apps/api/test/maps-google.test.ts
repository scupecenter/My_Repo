import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/** Migration 8900, contract 0.15.8900: Google Maps as a second provider. The key lives in the server environment only; every call goes through the server, to fixed hosts, with minimal field masks. */
const KEY = 'AIzaTESTKEY0123456789abcdefghijkl';
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
const calls: { url: string; init: RequestInit | undefined }[] = [];

const SEED = { enabled: false, tile_url: '', min_zoom: 0, max_zoom: 18, attribution: '', center_lat: 32.9, center_lon: 13.2, default_zoom: 6, weather_mode: 'off', weather_note_en: '', weather_note_ar: '', route_link_url: '' };
const GOOG = { enabled: true, default_provider: 'osm', geocoding: true, places: true, routing: true, road_tiles: true, satellite: true, street_view: true, click_pin: true, tier: 'free', cap_geocoding: 10000, cap_places: 10000, cap_routes: 10000, cap_tiles: 100000, alert_percent: 80, hard_stop: true, region: 'LY', persist_usage: false };
const save = (google: unknown, reason = 'Maps test') => putUiFeatures(admin, { sections: { map: { ...SEED, google } }, reason });
const codes = (res: { body: any }): string[] => (res.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`).sort();

beforeAll(async () => {
  app = await startApp({ googleMapsApiKey: KEY });
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', async (u: URL | string, init?: RequestInit) => {
    const url = String(u);
    if (!/googleapis\.com/.test(url)) return real(u, init);
    calls.push({ url, init });
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.includes('/geocode/json')) return json({ results: [{ formatted_address: 'Tripoli, Libya', place_id: 'ChIJabcdefghij', geometry: { location: { lat: 32.88, lng: 13.19 } }, secret: 'x' }] });
    if (url.includes('places:autocomplete')) return json({ suggestions: [{ placePrediction: { placeId: 'ChIJabcdefghij', text: { text: 'Tripoli Tower' } } }] });
    if (url.includes('/v1/places/')) return json({ id: 'ChIJabcdefghij', displayName: { text: 'Tripoli Tower' }, formattedAddress: 'Tripoli', location: { latitude: 32.9, longitude: 13.2 } });
    if (url.includes('computeRoutes')) return json({ routes: [{ distanceMeters: 12000, duration: '900s', polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' } }] });
    if (url.includes('createSession')) return json({ session: 'SESSIONTOKEN', expiry: String(Math.floor(Date.now() / 1000) + 86400) });
    if (url.includes('/2dtiles/')) return new Response(Buffer.from([137, 80, 78, 71]), { status: 200, headers: { 'content-type': 'image/png' } });
    return new Response('{}', { status: 404 });
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await putUiFeatures(admin, { sections: { map: SEED }, reason: 'Back to the default' });
  await db.end();
  await app.close();
});

describe('Google Maps provider', () => {
  it('is off by default: the section has the seed, status says unavailable, every call is 404 and nothing is sent to Google', async () => {
    const st = await plain.api.call('get', '/maps/google/status');
    expect(st.status).toBe(200);
    expect(st.body).toMatchObject({ available: false, enabled: false, key_configured: true });
    expect(Object.values(st.body.features).every((v) => v === false)).toBe(true);
    expect((await plain.api.call('get', `/maps/google/geocode?q=Tripoli`)).status).toBe(404);
    expect(calls.length).toBe(0);
    expect(JSON.stringify(st.body)).not.toContain(KEY);
  });

  it('validates the google block (closed keys, booleans, caps, percent, country) and a plain user cannot save it', async () => {
    for (const bad of [{ ...GOOG, extra: 1 }, { ...GOOG, enabled: 'yes' }, { ...GOOG, tier: 'gold' }, { ...GOOG, cap_places: -1 }, { ...GOOG, alert_percent: 0 }, { ...GOOG, region: 'LBY' }, { ...GOOG, default_provider: 'bing' }]) {
      const r = await save(bad);
      expect(r.status).toBe(422);
      expect(codes(r).every((c) => c.startsWith('/sections/map/google'))).toBe(true);
    }
    expect((await putUiFeatures(plain, { sections: { map: { ...SEED, google: GOOG } }, reason: 'No' })).status).toBe(403);
    const ok = await save(GOOG, 'Turn Google Maps on');
    expect(ok.status).toBe(200);
    expect(ok.body.sections.map.google).toEqual(GOOG);
    const rows = await db.query("SELECT after FROM audit_log WHERE action = 'ui_features_update' ORDER BY id DESC LIMIT 1");
    expect(rows.rows[0]?.after?.map?.google).toEqual(GOOG);
  });

  it('geocodes, reverse geocodes, suggests and reads a place with the key in the server call only and trimmed answers', async () => {
    calls.length = 0;
    const g = await plain.api.call('get', `/maps/google/geocode?q=Tripoli tower`);
    expect(g.status).toBe(200);
    expect(g.body.results).toEqual([{ lat: 32.88, lon: 13.19, label: 'Tripoli, Libya', place_id: 'ChIJabcdefghij' }]);
    expect(calls[0]!.url).toContain('https://maps.googleapis.com/maps/api/geocode/json');
    expect(calls[0]!.url).toContain('region=ly');
    const r = await plain.api.call('get', `/maps/google/reverse?lat=32.88&lon=13.19`);
    expect(r.body.results).toHaveLength(1);
    const sess = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    const a = await plain.api.call('get', `/maps/google/places/autocomplete?q=tripoli&session=${sess}`);
    expect(a.body.results).toEqual([{ place_id: 'ChIJabcdefghij', label: 'Tripoli Tower' }]);
    const auto = calls.find((c) => c.url.includes('places:autocomplete'))!;
    expect((auto.init!.headers as Record<string, string>)['x-goog-api-key']).toBe(KEY);
    expect(String(auto.init!.body)).toContain(sess);
    const p = await plain.api.call('get', `/maps/google/places/ChIJabcdefghij?session=${sess}`);
    expect(p.body).toMatchObject({ lat: 32.9, lon: 13.2, name: 'Tripoli Tower' });
    const det = calls.find((c) => c.url.includes('/v1/places/'))!;
    expect((det.init!.headers as Record<string, string>)['x-goog-fieldmask']).toBe('id,displayName.text,formattedAddress,location');
    expect(JSON.stringify([g.body, r.body, a.body, p.body])).not.toContain(KEY);
    expect((await plain.api.call('get', `/maps/google/geocode?q=x&evil=1`)).status).toBe(422);
    expect((await plain.api.call('get', `/maps/google/reverse?lat=999&lon=1`)).status).toBe(422);
  });

  it('routes with the Routes API and a minimal field mask, and serves tiles through the server', async () => {
    calls.length = 0;
    const r = await plain.api.call('get', `/maps/google/route?points=32.9,13.2;32.8,13.1;32.7,13.0`);
    expect(r.body).toEqual({ found: true, distance_m: 12000, duration_s: 900, polyline: '_p~iF~ps|U_ulLnnqC' });
    const rc = calls.find((c) => c.url.includes('computeRoutes'))!;
    expect(rc.url).toBe('https://routes.googleapis.com/directions/v2:computeRoutes');
    expect((rc.init!.headers as Record<string, string>)['x-goog-fieldmask']).toBe('routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline');
    expect(JSON.parse(String(rc.init!.body)).intermediates).toHaveLength(1);
    expect((await plain.api.call('get', `/maps/google/route?points=32.9,13.2`)).status).toBe(422);
    const t = await plain.api.call('get', '/maps/google/tiles/roadmap/3/4/2');
    expect(t.status).toBe(200);
    expect(t.headers['content-type']).toContain('image/png');
    expect((await plain.api.call('get', '/maps/google/tiles/roadmap/3/9/2')).status).toBe(422);
    expect((await plain.api.call('get', '/maps/google/tiles/terrain/3/1/2')).status).toBe(422);
  });

  it('a switched-off feature is 404, the hard stop answers 429 at the cap, and usage is admin only', async () => {
    expect((await save({ ...GOOG, routing: false, satellite: false })).status).toBe(200);
    expect((await plain.api.call('get', `/maps/google/route?points=32.9,13.2;32.8,13.1`)).status).toBe(404);
    expect((await plain.api.call('get', '/maps/google/tiles/satellite/3/1/2')).status).toBe(404);
    expect((await save({ ...GOOG, cap_geocoding: 1 })).status).toBe(200);
    const first = await plain.api.call('get', `/maps/google/geocode?q=a`);
    const used = (await admin.api.call('get', '/maps/google/usage')).body.usage.geocoding.used;
    const second = await plain.api.call('get', `/maps/google/geocode?q=b`);
    expect([first.status, second.status]).toContain(429);
    const u = await admin.api.call('get', '/maps/google/usage');
    expect(u.status).toBe(200);
    expect(u.body).toMatchObject({ key_configured: true, since: 'server_start' });
    expect(u.body.usage.geocoding.cap).toBe(1);
    expect(used).toBeGreaterThan(0);
    expect((await plain.api.call('get', '/maps/google/usage')).status).toBe(403);
    expect((await save({ ...GOOG, cap_geocoding: 0, hard_stop: false })).status).toBe(200);
    expect((await plain.api.call('get', `/maps/google/geocode?q=c`)).status).toBe(200);
  });

  it('persistent usage (8901): with persist_usage on the counts live in the definer-only table and a restart cannot reset them', async () => {
    expect((await save({ ...GOOG, persist_usage: true, cap_geocoding: 0, hard_stop: false })).status).toBe(200);
    expect((await plain.api.call('get', `/maps/google/geocode?q=persist-a`)).status).toBe(200);
    expect((await plain.api.call('get', `/maps/google/geocode?q=persist-b`)).status).toBe(200);
    const month = new Date().toISOString().slice(0, 7);
    const u = await admin.api.call('get', '/maps/google/usage');
    expect(u.body).toMatchObject({ since: 'month_start', persist: true });
    const before = u.body.usage.geocoding.used as number;
    expect(before).toBeGreaterThanOrEqual(2);
    const rows = await db.query(`SELECT feature, used FROM maps_google_usage WHERE usage_month = $1`, [month]);
    expect(rows.rows).toContainEqual({ feature: 'geocoding', used: before });
    // deny by default: RLS on, the only policy is pmis_definer, and pmis_app holds no direct grant on the table
    const rel = await db.query(`SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'maps_google_usage'::regclass`);
    expect(rel.rows[0]?.relrowsecurity).toBe(true);
    const pol = await db.query(`SELECT p.polname FROM pg_policy p WHERE p.polrelid = 'maps_google_usage'::regclass`);
    expect(pol.rows.map((r: { polname: string }) => r.polname)).toEqual(['maps_google_usage_definer']);
    const grants = await db.query(`SELECT grantee FROM information_schema.role_table_grants WHERE table_name = 'maps_google_usage' AND grantee = 'pmis_app'`);
    expect(grants.rows).toEqual([]);
    // one more call adds to the same row (no reset, monotonic)
    expect((await plain.api.call('get', `/maps/google/geocode?q=persist-c`)).status).toBe(200);
    const after = (await admin.api.call('get', '/maps/google/usage')).body.usage.geocoding.used as number;
    expect(after).toBe(before + 1);
  });
});
