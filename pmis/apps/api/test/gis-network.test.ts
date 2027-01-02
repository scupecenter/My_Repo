import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { buildAiDraft, geofenceStatus, gisCsv, navigationLink, orderStops } from '../src/gis/gis.rules';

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

  it('neutralises spreadsheet formula prefixes in the report CSV', () => {
    const csv = gisCsv([
      { project_code: '=2+2', network_code: '+SUM(A1:A9)', site_code: '-2+2', site_name: '@SUM(A1:A9)', longitude: -0.5 },
      { project_code: 'program', network_code: 'NET-1', site_code: 'S,1', site_name: '  =cmd', longitude: 13.2 },
    ]);
    const lines = csv.trimEnd().split('\n');
    expect(lines[1]).toBe("'=2+2,'+SUM(A1:A9),'-2+2,'@SUM(A1:A9),-0.5");
    expect(lines[2]).toBe('program,NET-1,"S,1",\'  =cmd,13.2');
    expect(gisCsv([])).toBe('project_code,network_code,site_code\n');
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
      region_id: site.region_id,
    });
    expect(created.status).toBe(201);
    const assigned = await editor.api.call('post', `/gis/networks/${created.body.id}/sites`, { site_ids: [site.id], role: 'hub' });
    expect(assigned.status).toBe(200);
    expect(assigned.body.sites.map((s: { id: string }) => s.id)).toContain(site.id);
    const route = await editor.api.call('get', `/gis/route?network_id=${created.body.id}&lat=32.9&lon=13.2`);
    expect(route.status).toBe(200);
    // A named network that is not visible is a 404, never the first network.
    const missing = await editor.api.call('get', '/gis/route?network_id=00000000-0000-4000-8000-000000003900&lat=32.9&lon=13.2');
    expect(missing.status).toBe(404);
    const unnamed = await editor.api.call('get', '/gis/route?lat=32.9&lon=13.2');
    expect(unnamed.status).toBe(200);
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
    // Accepted is final: a second decision is refused, state unchanged.
    const again = await editor.api.call('post', `/gis/field-collections/${first.body.id}/review`, { state: 'rejected' });
    expect(again.status).toBe(409);
    // pending -> reviewed -> accepted is the one two-step path.
    const second = await editor.api.call('post', '/gis/field-collections', { ...body, client_id: 'isdp08-client-0003' });
    expect(second.status).toBe(201);
    expect((await editor.api.call('post', `/gis/field-collections/${second.body.id}/review`, { state: 'reviewed' })).status).toBe(200);
    expect((await editor.api.call('post', `/gis/field-collections/${second.body.id}/review`, { state: 'reviewed' })).status).toBe(409);
    expect((await editor.api.call('post', `/gis/field-collections/${second.body.id}/review`, { state: 'accepted' })).status).toBe(200);
    const bad = await editor.api.call('post', '/gis/field-collections', { ...body, client_id: 'isdp08-client-0002', latitude: 999 });
    expect(bad.status).toBe(422);
  });

  it('a global (NULL-region) network is written only with an all-regions scope, and the summary honours project_code', async () => {
    const global = await admin.api.call('post', '/gis/networks', {
      project_code: 'PRJ3900', code: 'NET-GLOBAL-3900', name_en: 'Global network', kind: 'network', color: '#0f766e',
    });
    expect(global.status).toBe(201);
    expect(global.body.region_id).toBeNull();
    expect((await admin.api.call('post', `/gis/networks/${global.body.id}/sites`, { site_ids: [site.id], role: 'hub' })).status).toBe(200);
    // The editor is region-scoped (regions 1-7, never all-regions): every
    // write door on the global network refuses, including adopting it into
    // their own region or creating another global network.
    expect((await editor.api.call('post', '/gis/networks', {
      project_code: 'PRJ3900', code: 'NET-SCOPED-NULL', name_en: 'Scoped global',
    })).status).toBe(403);
    expect((await editor.api.call('put', `/gis/networks/${global.body.id}`, {
      project_code: 'PRJ3900', code: 'NET-GLOBAL-3900', name_en: 'Adopted', region_id: site.region_id,
    })).status).toBe(403);
    expect((await editor.api.call('post', `/gis/networks/${global.body.id}/sites`, { site_ids: [site.id], role: 'node' })).status).toBe(403);
    expect((await editor.api.call('delete', `/gis/networks/${global.body.id}/sites/${site.id}`)).status).toBe(403);
    // The summary counters follow the project filter, all of them.
    const filtered = await admin.api.call('get', '/gis/overview?project_code=PRJ3900');
    expect(filtered.status).toBe(200);
    expect(filtered.body.summary.networks).toBeGreaterThanOrEqual(1);
    expect(filtered.body.summary.assigned_sites).toBeGreaterThanOrEqual(1);
    const none = await admin.api.call('get', '/gis/overview?project_code=NOPE3900');
    expect(none.status).toBe(200);
    expect(none.body.summary).toEqual({
      networks: 0, assigned_sites: 0, unassigned_sites: 0, sites_without_coordinates: 0,
      open_tasks: 0, late_tasks: 0, field_pending: 0, field_outside_geofence: 0,
    });
    // A draft on the global network (or on no site/network at all) is decided
    // only with an all-regions approve scope.
    for (const networkId of [global.body.id, null]) {
      const ins = await db.query(
        "INSERT INTO gis_ai_drafts (project_code, network_id, requested_by, prompt, draft) VALUES ('PRJ3900', $1, $2, 'Review the global network', '{}'::jsonb) RETURNING id",
        [networkId, admin.user.id],
      );
      const draftId = ins.rows[0].id as string;
      expect((await editor.api.call('post', `/gis/ai-drafts/${draftId}/decide`, { state: 'approved' })).status).toBe(404);
      const decided = await admin.api.call('post', `/gis/ai-drafts/${draftId}/decide`, { state: 'approved' });
      expect(decided.status).toBe(200);
      expect(decided.body.state).toBe('approved');
    }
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
