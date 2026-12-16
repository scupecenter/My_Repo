import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { delegate, releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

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

beforeAll(async () => {
  // Serialise with the other suites that write the shared ui.features row (see helpers).
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  delegateAll = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  await delegate(db, delegateAll.user.id, [['admin.settings', 'edit']]);
}, 600_000);   // waiting for the ui.features lock can outlast the 120 s hook timeout
afterAll(async () => {
  await db.end();
  await app.close();
  await releaseUiFeaturesLock(uiLock);
});

const codes = (res: { body: any }): string[] => (res.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`).sort();
const SEED = { enabled: false, tile_url: '', min_zoom: 0, max_zoom: 18, attribution: '', center_lat: 32.9, center_lon: 13.2, default_zoom: 6, weather_mode: 'off', weather_note_en: '', weather_note_ar: '', route_link_url: '', tile_source: 'self_hosted', google_enabled: false, google_layer: 'roadmap', geocoding_provider: 'none', google_region: '', gis_enabled: true, gis_provider: 'osm', gis_layers_visible: ['networks', 'sites', 'tasks', 'geofence', 'field'], gis_cluster_radius_px: 48, gis_geofence_radius_m: 500, gis_field_collection_enabled: true, gis_offline_enabled: true, gis_require_geofence: false, gis_max_accuracy_m: 100, gis_notify_on_collection: true, gis_ai_draft_enabled: false, gis_route_max_stops: 50 };
const KEY = 'TEST-FAKE-GOOGLE-KEY-00000000000000';
const putKey = (who: Actor, body: unknown) => who.api.call('put', '/settings/map-google-key', body);

describe('Google Maps settings (0.15.9635)', () => {
  it('is off by default: self-hosted tiles, Google off, no geocoding, no key', async () => {
    const res = await plain.api.call('get', '/settings/ui-features');
    expect(res.status).toBe(200);
    expect(res.body.sections.map).toEqual(SEED);
    const st = await plain.api.call('get', '/maps/google/status');
    expect(st.status).toBe(200);
    expect(st.body).toEqual({ available: false, enabled: false, key_configured: false, tile_source: 'self_hosted', google_layer: 'roadmap', geocoding: false, region: '' });
    const key = await admin.api.call('get', '/settings/map-google-key');
    expect(key.status).toBe(200);
    expect(key.body).toEqual({ key_configured: false });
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
    expect((await putKey(admin, { key: 'short', reason: 'Bad key' })).status).toBe(422);
    expect((await putKey(admin, { key: KEY })).status).toBe(422);
    expect((await putKey(admin, { key: KEY, clear: true, reason: 'Both' })).status).toBe(422);
    const ok = await putKey(admin, { key: KEY, reason: 'Google Maps key for the site map' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ key_configured: true });
    expect(JSON.stringify(ok.body)).not.toContain(KEY);
    const read = await admin.api.call('get', '/settings/map-google-key');
    expect(read.body).toEqual({ key_configured: true });
    expect(JSON.stringify(read.body)).not.toContain(KEY);
    const rows = await db.query("SELECT secret_enc FROM map_google_key WHERE id = 1");
    expect(rows.rows[0]?.secret_enc).toMatch(/^v1:/);
    expect(rows.rows[0]?.secret_enc).not.toContain(KEY);
    const audit = await db.query("SELECT after FROM audit_log WHERE action = 'map_google_key_save' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0]?.after).toEqual({ key_configured: true });
    expect(JSON.stringify(audit.rows[0]?.after)).not.toContain(KEY);
  });

  it('Google turns on once the key is saved, and the key cannot be removed while Google is on', async () => {
    const on = await putUiFeatures(admin, { sections: { map: { ...SEED, enabled: true, google_enabled: true, tile_source: 'google', google_layer: 'satellite', geocoding_provider: 'google', google_region: 'LY' } }, reason: 'Google Maps on' });
    expect(on.status).toBe(200);
    expect(on.body.sections.map).toMatchObject({ tile_source: 'google', google_enabled: true, google_layer: 'satellite', geocoding_provider: 'google', google_region: 'LY' });
    const st = await plain.api.call('get', '/maps/google/status');
    expect(st.body).toMatchObject({ available: true, enabled: true, key_configured: true, tile_source: 'google', google_layer: 'satellite', geocoding: true, region: 'LY' });
    const refused = await putKey(admin, { clear: true, reason: 'Remove the key' });
    expect(refused.status).toBe(422);
    expect(codes(refused)).toContain('/key:invalid');
    const off = await putUiFeatures(admin, { sections: { map: SEED }, reason: 'Google Maps off again' });
    expect(off.status).toBe(200);
    const cleared = await putKey(admin, { clear: true, reason: 'Remove the key' });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toEqual({ key_configured: false });
    const gone = await admin.api.call('get', '/settings/map-google-key');
    expect(gone.body).toEqual({ key_configured: false });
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
});
