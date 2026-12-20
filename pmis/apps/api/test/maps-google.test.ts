import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/** Migrations 8900/9446 + 9635: Google Maps as a second provider. The key is the sealed write-only key entered in Settings (never a server-environment key); every call goes through the server, to fixed hosts, with minimal field masks, counted monthly in the database. */
const KEY = 'TEST-FAKE-GOOGLE-KEY-00000000000000';
let app: NestExpressApplication;
let db: PgClient;
let uiLock: PgClient;
let admin: Actor;
let plain: Actor;
const calls: { url: string; init: RequestInit | undefined }[] = [];

const SEED = { enabled: true, tile_url: '', min_zoom: 0, max_zoom: 18, attribution: '', center_lat: 32.9, center_lon: 13.2, default_zoom: 6, weather_mode: 'off', weather_note_en: '', weather_note_ar: '', route_link_url: '', tile_source: 'google', google_enabled: true, google_layer: 'roadmap', geocoding_provider: 'google', google_region: 'LY', gis_enabled: true, gis_provider: 'osm', gis_layers_visible: ['networks', 'sites', 'tasks', 'geofence', 'field'], gis_cluster_radius_px: 48, gis_geofence_radius_m: 500, gis_field_collection_enabled: true, gis_offline_enabled: true, gis_require_geofence: false, gis_max_accuracy_m: 100, gis_notify_on_collection: true, gis_ai_draft_enabled: false, gis_route_max_stops: 50 };
const GOOG = { enabled: true, default_provider: 'osm', geocoding: true, places: true, routing: true, road_tiles: true, satellite: true, street_view: true, click_pin: true, tier: 'free', cap_geocoding: 10000, cap_places: 10000, cap_routes: 10000, cap_tiles: 100000, alert_percent: 80, hard_stop: true, region: 'LY' };
const GOOGLE_OFF = { enabled: false, default_provider: 'osm', geocoding: false, places: false, routing: false, road_tiles: false, satellite: false, street_view: false, click_pin: false, tier: 'free', cap_geocoding: 10000, cap_places: 10000, cap_routes: 10000, cap_tiles: 100000, alert_percent: 80, hard_stop: true, region: '' };
const DEFAULT_MAP = { ...SEED, enabled: false, tile_source: 'self_hosted', google_enabled: false, geocoding_provider: 'none', google_region: '', google: GOOGLE_OFF };
const save = (google: unknown, reason = 'Maps test') => putUiFeatures(admin, { sections: { map: { ...SEED, google } }, reason });
const codes = (res: { body: any }): string[] => (res.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`).sort();

beforeAll(async () => {
  // Serialise with the other suites that write the shared ui.features row (see helpers).
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  const keyState = await admin.api.call('get', '/settings/map-google-key');
  const savedKey = await admin.api.call('put', '/settings/map-google-key', { key: KEY, reason: 'Google Maps key for the usage test' }, { 'If-Match': `"${keyState.body.version}"` });
  if (savedKey.status !== 200) throw new Error(`sealed key save failed: ${savedKey.status}`);
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', async (u: URL | string, init?: RequestInit) => {
    const url = String(u);
    if (!/^https:\/\/(maps|tile|places|routes)\.googleapis\.com\//.test(url)) return real(u, init);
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
}, 600_000);   // waiting for the ui.features lock can outlast the 120 s hook timeout
afterAll(async () => {
  vi.unstubAllGlobals();
  await putUiFeatures(admin, { sections: { map: DEFAULT_MAP }, reason: 'Back to the default' });
  const keyState = await admin.api.call('get', '/settings/map-google-key');
  await admin.api.call('put', '/settings/map-google-key', { clear: true, reason: 'Remove the usage-test key' }, { 'If-Match': `"${keyState.body.version}"` });
  await db.end();
  await app.close();
  await releaseUiFeaturesLock(uiLock);
});

describe('Google Maps provider', () => {
  it('with the google block off every feature is off, every call is 404 and nothing is sent to Google', async () => {
    expect((await save({ ...GOOG, enabled: false })).status).toBe(200);
    const st = await plain.api.call('get', '/maps/google/status');
    expect(st.status).toBe(200);
    expect(st.body).toMatchObject({ available: false, geocoding: false, key_configured: true });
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
    await db.query('DELETE FROM maps_google_usage');
    expect((await save({ ...GOOG, cap_geocoding: 1 })).status).toBe(200);
    const first = await plain.api.call('get', `/maps/google/geocode?q=a`);
    const used = (await admin.api.call('get', '/maps/google/usage')).body.usage.geocoding.used;
    const second = await plain.api.call('get', `/maps/google/geocode?q=b`);
    expect([first.status, second.status]).toContain(429);
    const u = await admin.api.call('get', '/maps/google/usage');
    expect(u.status).toBe(200);
    expect(u.body).toMatchObject({ key_configured: true, since: 'month_start' });
    expect(u.body.usage.geocoding.cap).toBe(1);
    expect(used).toBeGreaterThan(0);
    expect((await plain.api.call('get', '/maps/google/usage')).status).toBe(403);
    expect((await save({ ...GOOG, cap_geocoding: 0, hard_stop: false })).status).toBe(200);
    expect((await plain.api.call('get', `/maps/google/geocode?q=c`)).status).toBe(200);
  });

  it('the monthly count is kept in the database (9446): a refused call is not counted, the table is closed to the app role, and the door needs a signed-in actor', async () => {
    await db.query('DELETE FROM maps_google_usage');
    expect((await save({ ...GOOG, cap_geocoding: 2 })).status).toBe(200);
    const st: number[] = [];
    for (const q of ['p', 'q', 'r']) st.push((await plain.api.call('get', `/maps/google/geocode?q=${q}`)).status);
    expect(st.filter((x) => x === 429)).toHaveLength(1);
    const row = (await db.query(`SELECT used::int AS used, alerted FROM maps_google_usage WHERE feature = 'geocoding'`)).rows[0] as { used: number; alerted: boolean };
    expect(row).toEqual({ used: 2, alerted: true });
    expect((await admin.api.call('get', '/maps/google/usage')).body.usage.geocoding).toMatchObject({ used: 2, cap: 2, reached: true });
    const rls = (await db.query(`SELECT relrowsecurity AS r, relforcerowsecurity AS f, has_table_privilege('pmis_app', 'maps_google_usage', 'SELECT') AS s, has_table_privilege('pmis_app', 'maps_google_usage', 'INSERT') AS i, has_table_privilege('pmis_app', 'maps_google_usage', 'UPDATE') AS u, has_table_privilege('pmis_app', 'maps_google_usage', 'DELETE') AS d, has_table_privilege('pmis_reset_owner', 'public.maps_google_usage', 'SELECT') AS ro FROM pg_class WHERE relname = 'maps_google_usage'`)).rows[0];
    expect(rls).toEqual({ r: true, f: true, s: false, i: false, u: false, d: false, ro: true });
    await expect(db.query(`SELECT maps_google_usage_add('2026-12', 'geocoding', 1, 0, false, 80)`)).rejects.toThrow(/no signed-in actor/);
    expect((await db.query(`SELECT position('maps_google_usage' IN pg_get_functiondef('public.data_reset_plan()'::regprocedure)) > 0 AS p`)).rows[0]).toEqual({ p: true });
  });

  it('one person is limited per minute and feature (30 geocoding calls), and another person is not affected', async () => {
    expect((await save({ ...GOOG, cap_geocoding: 0, hard_stop: false })).status).toBe(200);
    const statuses: number[] = [];
    let retry = '';
    for (let i = 0; i < 40; i++) {
      const r = await plain.api.call('get', `/maps/google/geocode?q=limit${i}`);
      statuses.push(r.status);
      if (r.status === 429) retry = String(r.headers['retry-after'] ?? '');
    }
    expect(statuses.filter((x) => x === 200).length).toBeLessThanOrEqual(30);
    expect(statuses.at(-1)).toBe(429);
    expect(Number(retry)).toBeGreaterThan(0);
    expect((await admin.api.call('get', `/maps/google/geocode?q=other`)).status).toBe(200);
  });
});
