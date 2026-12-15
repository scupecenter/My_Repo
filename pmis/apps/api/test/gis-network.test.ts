import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { buildAiDraft, geofenceStatus, navigationLink, orderStops } from '../src/gis/gis.rules';

/**
 * ISDP-08 (migration 12308, contract 0.15.12308): the GIS network layer, project -> network -> site,
 * over the merged map and geofence. OSM is the base provider; Google is only the 9635 settings
 * option. Field collection is idempotent for the offline outbox; AI output is a draft only.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let editor: Actor;
let viewer: Actor;
let site: { id: string; region_id: number; latitude: number | null; longitude: number | null };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  editor = await actor(app, db, {
    level: 'view',
    grants: G('sites', 'view', 'create', 'edit', 'approve', 'export'),
    regions: [1, 2, 3, 4, 5, 6, 7],
    modules: null,
  });
  viewer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  const r = await db.query(
    'SELECT id, region_id, latitude::float8 AS latitude, longitude::float8 AS longitude FROM sites WHERE is_active ORDER BY site_code LIMIT 1',
  );
  site = r.rows[0];
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('GIS rules (pure)', () => {
  it('orders navigation stops nearest-first and links only from the admin template', () => {
    const stops = orderStops({ lat: 32.9, lon: 13.2 }, [
      { id: 'b', site_code: 'B', name: 'B', lat: 33.1, lon: 13.4 },
      { id: 'a', site_code: 'A', name: 'A', lat: 32.91, lon: 13.21 },
    ], 50);
    expect(stops.map((s) => s.site_code)).toEqual(['A', 'B']);
    expect(navigationLink('', stops)).toBe('');
    expect(navigationLink('https://maps.example/dir/{points}', stops)).toContain('32.91,13.21');
  });

  it('judges the geofence and builds a draft that applies nothing', () => {
    expect(geofenceStatus({ lat: 32.9, lon: 13.2 }, { lat: 32.9005, lon: 13.2005 }, 500).status).toBe('inside');
    expect(geofenceStatus(null, { lat: 32.9, lon: 13.2 }, 500).status).toBe('unknown');
    const draft = buildAiDraft('review', {
      networks: 1, assigned_sites: 2, unassigned_sites: 3, sites_without_coordinates: 0,
      open_tasks: 4, late_tasks: 1, field_pending: 0, field_outside_geofence: 0,
    }, 'osm');
    expect(draft.applied).toBe(false);
    expect(draft.findings.join(' ')).toContain('no GIS network');
  });
});

describe('GIS network layer (0.15.12308)', () => {
  it('overview: OSM base, seeded layers, live summary; a viewer cannot write', async () => {
    const res = await viewer.api.call('get', '/gis/overview');
    expect(res.status).toBe(200);
    expect(res.body.settings.gis_provider).toBe('osm');
    expect(res.body.layers.map((l: { code: string }) => l.code)).toContain('geofence');
    expect(res.body.summary).toHaveProperty('unassigned_sites');
    const denied = await viewer.api.call('post', '/gis/networks', { code: 'NET-X', name_en: 'No' });
    expect(denied.status).toBe(403);
  });

  it('creates a network, assigns a site, plans a route and reports it', async () => {
    const created = await editor.api.call('post', '/gis/networks', {
      project_code: 'program', code: 'NET-ISDP08', name_en: 'ISDP-08 network', name_ar: 'شبكة', kind: 'network', color: '#0f766e',
    });
    expect(created.status).toBe(201);
    const assigned = await editor.api.call('post', `/gis/networks/${created.body.id}/sites`, { site_ids: [site.id], role: 'hub' });
    expect(assigned.status).toBe(200);
    expect(assigned.body.sites.map((s: { id: string }) => s.id)).toContain(site.id);
    const route = await editor.api.call('get', `/gis/route?network_id=${created.body.id}&lat=32.9&lon=13.2`);
    expect(route.status).toBe(200);
    expect(route.body.provider).toBe('osm');
    const report = await editor.api.call('get', '/gis/report?project_code=program');
    expect(report.status).toBe(200);
    expect(report.body.rows.some((r: { network_code: string }) => r.network_code === 'NET-ISDP08')).toBe(true);
    const csv = await editor.api.call('get', '/gis/report?format=csv');
    expect(csv.status).toBe(200);
  });

  it('field collection is replay-safe, geofenced, notified and reviewable', async () => {
    const lat = site.latitude ?? 32.9;
    const lon = site.longitude ?? 13.2;
    const body = {
      client_id: 'isdp08-client-0001', site_id: site.id, kind: 'point',
      latitude: lat, longitude: lon, accuracy_m: 12, captured_at: new Date().toISOString(),
    };
    const first = await editor.api.call('post', '/gis/field-collections', body);
    expect(first.status).toBe(201);
    expect(first.body.geofence_status).toBe(site.latitude === null ? 'unknown' : 'inside');
    const replay = await editor.api.call('post', '/gis/field-collections', body);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
    expect(replay.body.replayed).toBe(true);
    const reviewed = await editor.api.call('post', `/gis/field-collections/${first.body.id}/review`, { state: 'accepted' });
    expect(reviewed.status).toBe(200);
    expect(reviewed.body.state).toBe('accepted');
    const bad = await editor.api.call('post', '/gis/field-collections', { ...body, client_id: 'isdp08-client-0002', latitude: 999 });
    expect(bad.status).toBe(422);
  });

  it('AI drafts are off by default and never apply themselves', async () => {
    const res = await editor.api.call('post', '/gis/ai-drafts', { prompt: 'Review the network layer' });
    expect(res.status).toBe(422);
    const layers = await admin.api.call('put', '/gis/layers', {
      reason: 'GIS layers check',
      layers: [{ code: 'networks', name_en: 'Networks', name_ar: 'الشبكات', kind: 'networks', visible_default: true, sort_order: 10 }],
    });
    expect(layers.status).toBe(200);
  });
});
