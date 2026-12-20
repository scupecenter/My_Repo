import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/** Migration 0412, contract 0.15.341: the site map on real tiles. The ui.features section map is closed, bounded, OFF by default, and the tile address is a path on this server only. */
let app: NestExpressApplication;
let db: PgClient;
let uiLock: PgClient;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  // Serialise with the other suites that write the shared ui.features row (see helpers).
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
}, 600_000);   // waiting for the ui.features lock can outlast the 120 s hook timeout
afterAll(async () => {
  await db.end();
  await app.close();
  await releaseUiFeaturesLock(uiLock);
});

const codes = (res: { body: any }): string[] => (res.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`).sort();
const SEED = { enabled: false, tile_url: '', min_zoom: 0, max_zoom: 18, attribution: '', center_lat: 32.9, center_lon: 13.2, default_zoom: 6, weather_mode: 'off', weather_note_en: '', weather_note_ar: '', route_link_url: '', tile_source: 'self_hosted', google_enabled: false, google_layer: 'roadmap', geocoding_provider: 'none', google_region: '', gis_enabled: true, gis_provider: 'osm', gis_layers_visible: ['networks', 'sites', 'tasks', 'geofence', 'field'], gis_cluster_radius_px: 48, gis_geofence_radius_m: 500, gis_field_collection_enabled: true, gis_offline_enabled: true, gis_require_geofence: false, gis_max_accuracy_m: 100, gis_notify_on_collection: true, gis_ai_draft_enabled: false, gis_route_max_stops: 50, google: { enabled: false, default_provider: 'osm', geocoding: false, places: false, routing: false, road_tiles: false, satellite: false, street_view: false, click_pin: false, tier: 'free', cap_geocoding: 10000, cap_places: 10000, cap_routes: 10000, cap_tiles: 100000, alert_percent: 80, hard_stop: true, region: '' } };
const ON = { ...SEED, enabled: true, tile_url: '/tiles/{z}/{x}/{y}.png', attribution: 'Map data from the server owner' };

describe('Map tiles setting', () => {
  it('is off by default and readable by everyone signed in', async () => {
    const res = await plain.api.call('get', '/settings/ui-features');
    expect(res.status).toBe(200);
    expect(res.body.sections.map).toEqual(SEED);
  });

  it('rejects another website, a missing placeholder and a path climb; saves a same-server path with an audit row; a plain user cannot save', async () => {
    for (const url of ['https://tile.example.org/{z}/{x}/{y}.png', '//evil.example/{z}/{x}/{y}.png', '/tiles/{z}/{x}.png', '/tiles/../{z}/{x}/{y}.png']) {
      const bad = await putUiFeatures(admin, { sections: { map: { ...ON, tile_url: url } }, reason: 'Bad address' });
      expect(bad.status).toBe(422);
      expect(codes(bad).every((c) => c.startsWith('/sections/map'))).toBe(true);
    }
    for (const link of ['http://maps.example.org/{points}', 'https://maps.example.org/dir/', 'https://maps.example.org/ {points}', 7]) {
      const badLink = await putUiFeatures(admin, { sections: { map: { ...ON, route_link_url: link } }, reason: 'Bad link' });
      expect(badLink.status).toBe(422);
      expect(codes(badLink)).toContain('/sections/map/route_link_url:invalid');
    }
    const badZoom = await putUiFeatures(admin, { sections: { map: { ...ON, min_zoom: 10, max_zoom: 5, extra: 1 } }, reason: 'Bad zoom' });
    expect(badZoom.status).toBe(422);
    const ok = await putUiFeatures(admin, { sections: { map: ON }, reason: 'Turn the tile map on' });
    expect(ok.status).toBe(200);
    expect(ok.body.sections.map).toEqual(ON);
    const rows = await db.query("SELECT after FROM audit_log WHERE action = 'ui_features_update' ORDER BY id DESC LIMIT 1");
    expect(rows.rows[0]?.after?.map).toEqual(ON);
    expect((await putUiFeatures(plain, { sections: { map: ON }, reason: 'No' })).status).toBe(403);
    const back = await putUiFeatures(admin, { sections: { map: SEED }, reason: 'Back to the default' });
    expect(back.status).toBe(200);
  });
});
