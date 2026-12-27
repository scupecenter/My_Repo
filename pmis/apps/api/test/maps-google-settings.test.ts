import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { beginAs, delegate, releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';
import { encryptSecret, parseEncKey } from '../src/common/totp';
import { MapsGoogleController } from '../src/maps/maps-google.controller';
import { MAP_SETTINGS_CATALOGUE } from '../src/maps/maps-google.schema';
import { GOOGLE_MAPS_USER_AGENT, GOOGLE_RATE_LIMITS, MapsGoogleService, googleSessionCacheKey } from '../src/maps/maps-google.service';
import { googleRetryDelayMs, shouldRetryGoogle } from '../src/maps/maps-google-retry';

/**
 * Migration 9635, contract 0.15.9635 (audit gap #11): Google Maps as a settings option next to the self-hosted tiles.
 * The tile layer choice, the master switch, the layer, the geocoding provider and the region live in the map section
 * of ui.features (OFF by default); the API key lives encrypted in map_google_key, written only through its own door
 * and read back only as key_configured. Tiles and geocoding go through the server proxy; the browser never sees the key.
 */
let app: NestExpressApplication;
let db: PgClient;
let uiLock: PgClient;
let admin: Actor;
let plain: Actor;
let delegateAll: Actor;
let outsider: Actor;

beforeAll(async () => {
  // Point 26: saving a key first proves it against Google; in tests Google is
  // a stub that accepts, so nothing leaves the process and no real key is used.
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('createSession')) return { status: 200, json: async () => ({ session: 'sess-ci', expiry: new Date(Date.now() + 3_600_000).toISOString() }) };
    return { status: 200, json: async () => ({ status: 'ZERO_RESULTS', results: [] }) };
  }));
  // Serialise with the other suites that write the shared ui.features row (see helpers).
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  delegateAll = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  await delegate(db, delegateAll.user.id, [['admin.settings', 'edit']]);
  outsider = await actor(app, db, { level: 'view', grants: G('my_work', 'view'), regions: [4], modules: null });
}, 600_000);   // waiting for the ui.features lock can outlast the 120 s hook timeout
afterAll(async () => {
  vi.unstubAllGlobals();
  await db.end();
  await app.close();
  await releaseUiFeaturesLock(uiLock);
});

const codes = (res: { body: any }): string[] => (res.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`).sort();
const SEED = { enabled: false, tile_url: '', min_zoom: 0, max_zoom: 18, attribution: '', center_lat: 32.9, center_lon: 13.2, default_zoom: 6, weather_mode: 'off', weather_note_en: '', weather_note_ar: '', route_link_url: '', tile_source: 'self_hosted', google_enabled: false, google_layer: 'roadmap', geocoding_provider: 'none', google_region: '', gis_enabled: true, gis_provider: 'osm', gis_layers_visible: ['networks', 'sites', 'tasks', 'geofence', 'field'], gis_cluster_radius_px: 48, gis_geofence_radius_m: 500, gis_field_collection_enabled: true, gis_offline_enabled: true, gis_require_geofence: false, gis_max_accuracy_m: 100, gis_notify_on_collection: true, gis_ai_draft_enabled: false, gis_route_max_stops: 50, google: { enabled: false, default_provider: 'osm', geocoding: false, places: false, routing: false, road_tiles: false, satellite: false, street_view: false, click_pin: false, tier: 'free', cap_geocoding: 10000, cap_places: 10000, cap_routes: 10000, cap_tiles: 100000, alert_percent: 80, hard_stop: true, region: '' } };
const KEY = 'TEST-FAKE-GOOGLE-KEY-00000000000000';
const putKey = async (who: Actor, body: unknown) => {
  const cur = await admin.api.call('get', '/settings/map-google-key');
  return who.api.call('put', '/settings/map-google-key', body, { 'If-Match': `"${cur.body.version}"` });
};

describe('Google Maps settings (0.15.9635)', () => {
  it('is off by default: self-hosted tiles, Google off, no geocoding, no key', async () => {
    const res = await plain.api.call('get', '/settings/ui-features');
    expect(res.status).toBe(200);
    expect(res.body.sections.map).toEqual(SEED);
    const st = await plain.api.call('get', '/maps/google/status');
    expect(st.status).toBe(200);
    expect(st.body).toEqual({ available: false, enabled: false, key_configured: false, tile_source: 'self_hosted', google_layer: 'roadmap', geocoding: false, region: '', features: { geocoding: false, places: false, routing: false, road_tiles: false, satellite: false, street_view: false, click_pin: false } });
    const key = await admin.api.call('get', '/settings/map-google-key');
    expect(key.status).toBe(200);
    expect(key.body.key_configured).toBe(false);
    expect(typeof key.body.version).toBe('number');
    expect(key.headers.etag).toBe(`"${key.body.version}"`);
    expect(JSON.stringify(key.body)).not.toContain('AIza');
  });

  it('refuses a Google tile layer or Google geocoding while Google is off, and refuses bad values', async () => {
    for (const map of [
      { ...SEED, tile_source: 'google' },
      { ...SEED, geocoding_provider: 'google' },
      { ...SEED, tile_source: 'bing' },
      { ...SEED, google_layer: 'terrain' },
      { ...SEED, geocoding_provider: 'osm' },
      { ...SEED, google_region: 'LYX' },
      { ...SEED, google_enabled: 'yes' },
    ]) {
      const bad = await putUiFeatures(admin, { sections: { map }, reason: 'Bad Google values' });
      expect(bad.status).toBe(422);
      expect(codes(bad).every((c) => c.startsWith('/sections/map'))).toBe(true);
    }
    expect((await putUiFeatures(plain, { sections: { map: SEED }, reason: 'No' })).status).toBe(403);
  });

  it('the key door: a plain user cannot save, a bad key and a missing reason are refused, a good key is stored and never returned', async () => {
    expect((await putKey(plain, { key: KEY, reason: 'Try it' })).status).toBe(403);
    // A delegate of admin.settings (all regions, fresh step-up) is still refused: System Admin only.
    expect((await putKey(delegateAll, { key: KEY, reason: 'Delegate tries' })).status).toBe(403);
    expect((await putKey(delegateAll, { clear: true, reason: 'Delegate clears' })).status).toBe(403);
    // A System Admin without a fresh step-up is refused with step_up_required.
    const noStep = await plainAdmin(app, db, false);
    const refusedStep = await putKey(noStep, { key: KEY, reason: 'No step-up' });
    expect(refusedStep.status).toBe(401);
    expect(refusedStep.body.code).toBe('step_up_required');
    // If-Match is required, and a stale version is refused.
    expect((await admin.api.call('put', '/settings/map-google-key', { key: KEY, reason: 'No If-Match' })).status).toBe(428);
    const cur = await admin.api.call('get', '/settings/map-google-key');
    expect((await admin.api.call('put', '/settings/map-google-key', { key: KEY, reason: 'Stale' }, { 'If-Match': `"${cur.body.version + 99}"` })).status).toBe(412);
    expect((await putKey(admin, { key: 'short', reason: 'Bad key' })).status).toBe(422);
    expect((await putKey(admin, { key: KEY })).status).toBe(422);
    expect((await putKey(admin, { key: KEY, clear: true, reason: 'Both' })).status).toBe(422);
    const ok = await putKey(admin, { key: KEY, reason: 'Google Maps key for the site map' });
    expect(ok.status).toBe(200);
    expect(ok.body.key_configured).toBe(true);
    expect(ok.body.version).toBe(cur.body.version + 1);
    expect(ok.headers.etag).toBe(`"${ok.body.version}"`);
    expect(JSON.stringify(ok.body)).not.toContain(KEY);
    const read = await admin.api.call('get', '/settings/map-google-key');
    expect(read.body).toEqual({ key_configured: true, version: ok.body.version });
    expect(JSON.stringify(read.body)).not.toContain(KEY);
    const rows = await db.query("SELECT secret_enc FROM map_google_key WHERE id = 1");
    expect(rows.rows[0]?.secret_enc).toMatch(/^v1:/);
    expect(rows.rows[0]?.secret_enc).not.toContain(KEY);
    const audit = await db.query("SELECT after FROM audit_log WHERE action = 'map_google_key_save' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0]?.after).toEqual({ key_configured: true, version: ok.body.version });
    expect(JSON.stringify(audit.rows[0]?.after)).not.toContain(KEY);
  });

  it('the database door itself refuses a delegate, a missing step-up and a stale version', async () => {
    const door = `SELECT admin_set_map_google_key('v1:${'A'.repeat(30)}', false, 'door test reason', $1) AS r`;
    // Delegate of admin.settings, even with a fresh step-up: System Admin only.
    await db.query('BEGIN');
    await beginAs(db, delegateAll.user.id, { stepupUntil: new Date(Date.now() + 300_000) });
    await expect(db.query(door, [null])).rejects.toThrow(/System Admin only/);
    await db.query('ROLLBACK');
    // System Admin without a step-up.
    await db.query('BEGIN');
    await beginAs(db, admin.user.id);
    await expect(db.query(door, [null])).rejects.toThrow(/step_up_required/);
    await db.query('ROLLBACK');
    // System Admin with a step-up but a stale If-Match version.
    await db.query('BEGIN');
    await beginAs(db, admin.user.id, { stepupUntil: new Date(Date.now() + 300_000) });
    await expect(db.query(door, [999999])).rejects.toThrow(/precondition_failed/);
    await db.query('ROLLBACK');
  });

  it('Google turns on once the key is saved, and the key cannot be removed while Google is on', async () => {
    const on = await putUiFeatures(admin, { sections: { map: { ...SEED, enabled: true, google_enabled: true, tile_source: 'google', google_layer: 'satellite', geocoding_provider: 'google', google_region: 'LY', google: { enabled: true, default_provider: 'osm', geocoding: true, places: false, routing: false, road_tiles: false, satellite: true, street_view: false, click_pin: false, tier: 'free', cap_geocoding: 10000, cap_places: 10000, cap_routes: 10000, cap_tiles: 100000, alert_percent: 80, hard_stop: true, region: '' } } }, reason: 'Google Maps on' });
    expect(on.status).toBe(200);
    expect(on.body.sections.map).toMatchObject({ tile_source: 'google', google_enabled: true, google_layer: 'satellite', geocoding_provider: 'google', google_region: 'LY' });
    const st = await plain.api.call('get', '/maps/google/status');
    expect(st.body).toMatchObject({ available: true, enabled: true, key_configured: true, tile_source: 'google', google_layer: 'satellite', geocoding: true, region: 'LY', features: { geocoding: true, places: false, routing: false, road_tiles: false, satellite: true, street_view: false, click_pin: false } });
    // The tile layer is the admin's setting (satellite here): asking for roadmap is refused, nothing is spent.
    expect((await plain.api.call('get', '/maps/google/tiles/roadmap/6/32/21')).status).toBe(404);
    const refused = await putKey(admin, { clear: true, reason: 'Remove the key' });
    expect(refused.status).toBe(422);
    expect(codes(refused)).toContain('/key:invalid');
    const off = await putUiFeatures(admin, { sections: { map: SEED }, reason: 'Google Maps off again' });
    expect(off.status).toBe(200);
    const cleared = await putKey(admin, { clear: true, reason: 'Remove the key' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.key_configured).toBe(false);
    expect(cleared.body.version).toBeGreaterThan(0);
    const gone = await admin.api.call('get', '/settings/map-google-key');
    expect(gone.body).toEqual({ key_configured: false, version: cleared.body.version });
  });

  it('geocoding and tiles answer 404 while Google is off or has no key (nothing of Google is called)', async () => {
    expect((await plain.api.call('get', '/maps/google/geocode?q=Tripoli')).status).toBe(404);
    expect((await plain.api.call('get', '/maps/google/tiles/roadmap/6/32/21')).status).toBe(404);
    // Google on but no key stored: still 404, never a 500 and nothing of Google is called.
    const on = await putUiFeatures(admin, { sections: { map: { ...SEED, enabled: true, google_enabled: true, tile_source: 'google', geocoding_provider: 'google' } }, reason: 'Google on without a key' });
    expect(on.status).toBe(200);
    expect((await plain.api.call('get', '/maps/google/geocode?q=Tripoli')).status).toBe(404);
    expect((await plain.api.call('get', '/maps/google/tiles/roadmap/6/32/21')).status).toBe(404);
    const back = await putUiFeatures(admin, { sections: { map: SEED }, reason: 'Google off again' });
    expect(back.status).toBe(200);
    expect((await plain.api.call('get', '/maps/google/geocode?q=')).status).toBe(422);
    expect((await plain.api.call('get', '/maps/google/tiles/terrain/6/32/21')).status).toBe(422);
  });

  it('the paid doors need a map-using module: an account without sites or dashboard spends nothing', async () => {
    expect((await outsider.api.call('get', '/maps/google/geocode?q=Tripoli')).status).toBe(403);
    expect((await outsider.api.call('get', '/maps/google/tiles/roadmap/6/32/21')).status).toBe(403);
  });
});

/** The paid-door guards with fakes: permission, the per-person rate, the daily
 * cap, the tile-session identity and the private tile cache header. Google
 * itself is a stubbed fetch; nothing leaves the process. */
describe('Google paid-door guards (unit)', () => {
  const ENC_HEX = '00'.repeat(32);
  const auth = { user: { id: 'user-3900' } } as never;
  const statusOf = (e: unknown): number | undefined =>
    (e as { getStatus?: () => number }).getStatus?.() ?? (e as { status?: number }).status;

  function fakeMaps(opts: { grants?: string[]; admin?: boolean; counts?: Map<string, number> } = {}) {
    const counts = opts.counts ?? new Map<string, number>();
    const limiter = {
      hit: async (key: string, limit: number) => {
        const n = (counts.get(key) ?? 0) + 1;
        counts.set(key, n);
        return n > limit ? 42 : 0;
      },
    };
    const enc = encryptSecret(parseEncKey(ENC_HEX)!, 'map-google', Buffer.from(KEY));
    const dbCall = {
      call: async (_a: unknown, sql: { strings: string[] }) =>
        sql.strings.join('').includes('ui_features_json')
          ? { sections: { map: { google_enabled: true, tile_source: 'google', geocoding_provider: 'google', google_layer: 'roadmap', google_region: 'LY', google: { enabled: true, geocoding: true, places: true, routing: true, road_tiles: true, satellite: true, street_view: true, click_pin: true } } } }
          : sql.strings.join('').includes('maps_google_usage_add')
            ? { allowed: true, used: 1, alert_now: false }
            : enc,
    };
    const access = {
      hasGrant: async (_a: unknown, m: string) => (opts.grants ?? ['sites']).includes(m),
      isAdmin: async () => opts.admin ?? false,
      isSystemAdmin: async () => true,
      requireAdmin: async () => undefined,
    };
    const stepUp = { require: async () => undefined };
    const svc = new MapsGoogleService(dbCall as never, access as never, limiter as never, stepUp as never, { totpEncKey: ENC_HEX } as never);
    return { svc, counts };
  }

  const fetchStub = () => {
    const fn = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('createSession')) {
        return { status: 200, json: async () => ({ session: 'sess-3900', expiry: new Date(Date.now() + 3_600_000).toISOString() }) };
      }
      if (u.includes('2dtiles')) {
        return { status: 200, arrayBuffer: async () => new Uint8Array([1, 2]).buffer, headers: { get: () => 'image/png' } };
      }
      return { status: 200, json: async () => ({ status: 'OK', results: [{ formatted_address: 'Tripoli', place_id: 'p1', geometry: { location: { lat: 32.9, lng: 13.2 } } }] }) };
    });
    vi.stubGlobal('fetch', fn);
    return fn;
  };
  afterEach(() => vi.unstubAllGlobals());

  it('refuses geocoding and tiles without sites/dashboard or the map-settings admin, before any Google call', async () => {
    const fn = fetchStub();
    const { svc } = fakeMaps({ grants: [] });
    await expect(svc.geocode(auth, { q: 'Tripoli' })).rejects.toSatisfy((e: unknown) => statusOf(e) === 403);
    await expect(svc.tile(auth, { layer: 'roadmap', z: 6, x: 32, y: 21 })).rejects.toSatisfy((e: unknown) => statusOf(e) === 403);
    expect(fn).not.toHaveBeenCalled();
    const adminSvc = fakeMaps({ grants: [], admin: true }).svc;
    expect((await adminSvc.geocode(auth, { q: 'Tripoli' })).results).toHaveLength(1);
    expect(GOOGLE_MAPS_USER_AGENT).toBe('Telecom-Site-Delivery-Workspace-maps/1.0 (site planning; non-personal)');
  });

  it('bounds geocoding per person per minute and by the daily cap, answering 429', async () => {
    fetchStub();
    const { svc } = fakeMaps();
    for (let i = 0; i < GOOGLE_RATE_LIMITS.geocodePerMinute; i++) await svc.geocode(auth, { q: 'Tripoli' });
    await expect(svc.geocode(auth, { q: 'Tripoli' })).rejects.toSatisfy((e: unknown) => statusOf(e) === 429);
    const counts = new Map<string, number>([['maps-google:geocode:global:day', GOOGLE_RATE_LIMITS.geocodePerDay]]);
    const capped = fakeMaps({ counts }).svc;
    await expect(capped.geocode(auth, { q: 'Tripoli' })).rejects.toSatisfy((e: unknown) => statusOf(e) === 429);
  });

  it('bounds tiles per person per minute and by the daily cap, answering 429', async () => {
    fetchStub();
    const { svc } = fakeMaps();
    for (let i = 0; i < GOOGLE_RATE_LIMITS.tilePerMinute; i++) {
      await svc.tile(auth, { layer: 'roadmap', z: 6, x: 32, y: 21 });
    }
    await expect(svc.tile(auth, { layer: 'roadmap', z: 6, x: 32, y: 21 }))
      .rejects.toSatisfy((e: unknown) => statusOf(e) === 429);
    const counts = new Map<string, number>([['maps-google:tile:global:day', GOOGLE_RATE_LIMITS.tilePerDay]]);
    const capped = fakeMaps({ counts }).svc;
    await expect(capped.tile(auth, { layer: 'roadmap', z: 6, x: 32, y: 21 }))
      .rejects.toSatisfy((e: unknown) => statusOf(e) === 429);
  });

  it('keys the tile session by layer, region and key identity, and drops sessions when the key changes', async () => {
    const fn = fetchStub();
    const a = googleSessionCacheKey('roadmap', 'LY', KEY);
    expect(googleSessionCacheKey('roadmap', 'ly', KEY)).toBe(a);
    expect(googleSessionCacheKey('satellite', 'LY', KEY)).not.toBe(a);
    expect(googleSessionCacheKey('roadmap', 'EG', KEY)).not.toBe(a);
    expect(googleSessionCacheKey('roadmap', 'LY', 'OTHER-FAKE-GOOGLE-KEY-000000000000')).not.toBe(a);
    expect(a).not.toContain(KEY);
    const sessions = () => fn.mock.calls.filter((c) => String(c[0]).includes('createSession')).length;
    const { svc } = fakeMaps();
    await svc.tile(auth, { layer: 'roadmap', z: 6, x: 32, y: 21 });
    await svc.tile(auth, { layer: 'roadmap', z: 6, x: 33, y: 21 });
    expect(sessions()).toBe(1);
    await svc.saveKey(auth, '"0"', { key: 'OTHER-FAKE-GOOGLE-KEY-000000000000', reason: 'Rotate the key' });
    await svc.tile(auth, { layer: 'roadmap', z: 6, x: 32, y: 21 });
    expect(sessions()).toBe(2);
  });

  it('refuses a tile layer that is not the admin setting, before any Google call or spend', async () => {
    const fn = fetchStub();
    const { svc, counts } = fakeMaps();
    // The setting in the fake is roadmap; satellite is the caller's choice and is refused.
    await expect(svc.tile(auth, { layer: 'satellite', z: 6, x: 32, y: 21 })).rejects.toSatisfy((e: unknown) => statusOf(e) === 404);
    expect(fn).not.toHaveBeenCalled();
    expect(counts.size).toBe(0);
    const ok = await svc.tile(auth, { layer: 'roadmap', z: 6, x: 32, y: 21 });
    expect(ok.contentType).toBe('image/png');
  });

  it('tests the entered or stored key against every configured service, never returning it', async () => {
    // The fake setting configures all four services explicitly (geocoding provider
    // google, tile source google, block and every feature switch switched on:
    // the feature switches default off, PLAN14-08).
    const fn = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('createSession')) return { status: 200, json: async () => ({ session: 'sess-test', expiry: new Date(Date.now() + 3_600_000).toISOString() }) };
      const host = new URL(u).hostname;
      if (host === 'places.googleapis.com' || host === 'routes.googleapis.com') return { status: 200, json: async () => ({}) };
      return { status: 200, json: async () => ({ status: 'ZERO_RESULTS', results: [] }) };
    });
    vi.stubGlobal('fetch', fn);
    const { svc } = fakeMaps();
    const entered = await svc.testKey(auth, { key: 'ENTERED-FAKE-GOOGLE-KEY-0000000000' });
    expect(entered.ok).toBe(true);
    expect(JSON.stringify(entered)).not.toContain('ENTERED-FAKE');
    const called = fn.mock.calls.map((c) => String(c[0]));
    expect(called.some((u) => u.includes('maps.googleapis.com/maps/api/geocode/json'))).toBe(true);
    expect(called.some((u) => u.includes('places.googleapis.com/v1/places:autocomplete'))).toBe(true);
    expect(called.some((u) => u.includes('routes.googleapis.com/directions/v2:computeRoutes'))).toBe(true);
    expect(called.some((u) => u.includes('tile.googleapis.com/v1/createSession'))).toBe(true);
    for (const label of ['Geocoding: ok', 'Places: ok', 'Routes: ok', 'Tiles: ok']) expect(entered.detail).toContain(label);
    const stored = await svc.testKey(auth, {});
    expect(stored.ok).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(KEY);
    // One refused service fails the test by name; the others are still tested,
    // nothing falls back to another service or provider.
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('createSession')) return { status: 200, json: async () => ({ session: 'sess-test' }) };
      const host = new URL(u).hostname;
      if (host === 'places.googleapis.com') return { status: 403, json: async () => ({}) };
      if (host === 'routes.googleapis.com') return { status: 200, json: async () => ({}) };
      return { status: 200, json: async () => ({ status: 'ZERO_RESULTS', results: [] }) };
    }));
    const refused = await svc.testKey(auth, { key: 'ENTERED-FAKE-GOOGLE-KEY-0000000000' });
    expect(refused.ok).toBe(false);
    expect(refused.detail).toContain('Places: failed');
    expect(refused.detail).toContain('Geocoding: ok');
    expect(JSON.stringify(refused)).not.toContain('ENTERED-FAKE');
    await expect(svc.testKey(auth, { key: 'short' })).rejects.toSatisfy((e: unknown) => statusOf(e) === 422);
  });

  it('point 26: a key Google refuses is not saved; a proven key is', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 403, json: async () => ({ status: 'REQUEST_DENIED', results: [] }) })));
    const { svc } = fakeMaps();
    await expect(svc.saveKey(auth, '"0"', { key: 'REFUSED-FAKE-GOOGLE-KEY-000000000', reason: 'Rotate' }))
      .rejects.toSatisfy((e: unknown) => statusOf(e) === 422);
    const fn = fetchStub();
    // A stale If-Match is refused before the billed proof: Google is not called.
    await expect(svc.saveKey(auth, '"99"', { key: 'PROVEN-FAKE-GOOGLE-KEY-0000000000', reason: 'Rotate' }))
      .rejects.toSatisfy((e: unknown) => statusOf(e) === 412);
    expect(fn).not.toHaveBeenCalled();
    const saved = await svc.saveKey(auth, '"0"', { key: 'PROVEN-FAKE-GOOGLE-KEY-0000000000', reason: 'Rotate' });
    expect(saved).toBeTruthy();
    expect(fn.mock.calls.length).toBeGreaterThan(0); // the proof really called Google first
  });

  it('point 46: a read retries 429/5xx/network twice, a billed POST never retries', async () => {
    expect(shouldRetryGoogle('GET', 429, 0)).toBe(true);
    expect(shouldRetryGoogle('GET', 503, 1)).toBe(true);
    expect(shouldRetryGoogle('GET', null, 0)).toBe(true);
    expect(shouldRetryGoogle('GET', 503, 2)).toBe(false);
    expect(shouldRetryGoogle('GET', 403, 0)).toBe(false);
    expect(shouldRetryGoogle('POST', 503, 0)).toBe(false);
    expect(googleRetryDelayMs(0)).toBe(250);
    expect(googleRetryDelayMs(1)).toBe(750);
    // End to end: geocoding survives one transient 503 from Google.
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls++;
      if (calls === 1) return { status: 503, json: async () => ({}) };
      return { status: 200, json: async () => ({ status: 'OK', results: [{ formatted_address: 'Tripoli', geometry: { location: { lat: 32.9, lng: 13.2 } } }] }) };
    }));
    const { svc, counts } = fakeMaps();
    expect((await svc.geocode(auth, { q: 'Tripoli' })).results).toHaveLength(1);
    expect(calls).toBe(2);
    // The retry is a second billed call: it spends against the caps again.
    expect([...counts.entries()].filter(([k]) => k.includes(':user:')).map(([, v]) => v)).toEqual([2]);
  });

  it('serves paid tiles with a private cache header, never public', async () => {
    const ctl = new MapsGoogleController({
      tile: async () => ({ body: Buffer.from([1]), contentType: 'image/png' }),
    } as never);
    const headers: Record<string, string> = {};
    await ctl.tile(auth, {}, { setHeader: (k: string, v: string) => { headers[k] = v; } } as never);
    expect(headers['Cache-Control']).toBe('private, max-age=86400');
    expect(headers['Cache-Control']).not.toContain('public');
  });
});

describe('PLAN14-08 maps settings catalogue', () => {
  it('every actual option declares owner, scope, input, default, priority, policy version, reader, disable effect', () => {
    // Every actual maps option, listed in full: the 29 map-section keys with their
    // MAP_SEED defaults, the 17 google-block keys with their GOOGLE_SEED defaults,
    // and the sealed key. Nothing actual may be missing, nothing extra declared.
    const actual: Record<string, unknown> = {
      'map.enabled': false, 'map.tile_url': '', 'map.min_zoom': 0, 'map.max_zoom': 18,
      'map.default_zoom': 6, 'map.attribution': '', 'map.center_lat': 32.9, 'map.center_lon': 13.2,
      'map.weather_mode': 'off', 'map.weather_note_en': '', 'map.weather_note_ar': '', 'map.route_link_url': '',
      'map.tile_source': 'self_hosted', 'map.google_enabled': false, 'map.google_layer': 'roadmap',
      'map.geocoding_provider': 'none', 'map.google_region': '',
      'map.gis_enabled': true, 'map.gis_provider': 'osm',
      'map.gis_layers_visible': ['networks', 'sites', 'tasks', 'geofence', 'field'],
      'map.gis_cluster_radius_px': 48, 'map.gis_geofence_radius_m': 500,
      'map.gis_field_collection_enabled': true, 'map.gis_offline_enabled': true,
      'map.gis_require_geofence': false, 'map.gis_max_accuracy_m': 100,
      'map.gis_notify_on_collection': true, 'map.gis_ai_draft_enabled': false, 'map.gis_route_max_stops': 50,
      'map.google.enabled': false, 'map.google.default_provider': 'osm',
      'map.google.geocoding': false, 'map.google.places': false, 'map.google.routing': false,
      'map.google.road_tiles': false, 'map.google.satellite': false, 'map.google.street_view': false,
      'map.google.click_pin': false, 'map.google.tier': 'free',
      'map.google.cap_geocoding': 10000, 'map.google.cap_places': 10000, 'map.google.cap_routes': 10000,
      'map.google.cap_tiles': 100000, 'map.google.alert_percent': 80, 'map.google.hard_stop': true,
      'map.google.region': '', 'map.google_key': 'not configured',
    };
    expect(Object.keys(actual)).toHaveLength(47);
    expect(MAP_SETTINGS_CATALOGUE.map((e) => e.key).sort()).toEqual(Object.keys(actual).sort());
    for (const e of MAP_SETTINGS_CATALOGUE) {
      expect(e.owner, e.key).toBe('System Admin');
      expect(e.scope, e.key).toBe('system');
      expect(e.input, e.key).toContain('Settings > Screens > Map');
      expect(e.default_value, e.key).toEqual(actual[e.key]);
      expect(e.priority, e.key).toBeTruthy();
      expect(e.policy_version, e.key).toBeTruthy();
      expect(e.reader, e.key).toBeTruthy();
      expect(e.disable_effect, e.key).toBeTruthy();
    }
    const byKey = new Map(MAP_SETTINGS_CATALOGUE.map((e) => [e.key, e]));
    expect(byKey.get('map.google_enabled')?.default_value).toBe(false);
    expect(byKey.get('map.google.enabled')?.default_value).toBe(false);
    // PLAN14-08: every paid feature switch defaults off on its own.
    for (const f of ['geocoding', 'places', 'routing', 'road_tiles', 'satellite', 'street_view', 'click_pin']) {
      expect(byKey.get(`map.google.${f}`)?.default_value, f).toBe(false);
    }
    expect(byKey.get('map.google_region')?.priority).toContain('wins over map.google.region');
    expect(byKey.get('map.google.region')?.priority).toContain('fallback');
  });
});
