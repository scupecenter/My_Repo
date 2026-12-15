import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { guard } from './handlers';

const B = API_BASE;

/** ISDP-08 (migration 12308): GIS network layer mocks — one project, one network, no sites yet. */
const overview = {
  settings: { gis_enabled: true, gis_provider: 'osm', gis_geofence_radius_m: 500 },
  projects: [{ id: null, code: 'program', name_en: 'Program', name_ar: null, status: 'active' }],
  layers: [
    { code: 'networks', name_en: 'Networks', name_ar: 'الشبكات', kind: 'networks', visible_default: true, min_zoom: 0, max_zoom: 19, opacity: 1, color: '#0f766e', sort_order: 10, is_active: true },
    { code: 'sites', name_en: 'Sites', name_ar: 'المواقع', kind: 'sites', visible_default: true, min_zoom: 0, max_zoom: 19, opacity: 1, color: '#1d4ed8', sort_order: 20, is_active: true },
    { code: 'geofence', name_en: 'Geofence', name_ar: 'السياج الجغرافي', kind: 'geofence', visible_default: true, min_zoom: 0, max_zoom: 19, opacity: 1, color: '#9333ea', sort_order: 40, is_active: true },
  ],
  networks: [],
  summary: {
    networks: 0, assigned_sites: 0, unassigned_sites: 0, sites_without_coordinates: 0,
    open_tasks: 0, late_tasks: 0, field_pending: 0, field_outside_geofence: 0,
  },
  as_of: '2026-12-15T00:00:00.000Z',
};

export const gisHandlers = [
  http.get(`${B}/gis/overview`, () => guard() ?? HttpResponse.json(overview)),
  http.post(`${B}/gis/networks`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: crypto.randomUUID(), project_code: b.project_code ?? 'program', code: b.code, name_en: b.name_en, sites: [], site_count: 0 }, { status: 201 });
  }),
  http.put(`${B}/gis/networks/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: params.id, ...b, sites: [], site_count: 0 });
  }),
  http.post(`${B}/gis/networks/:id/sites`, ({ params }) => guard() ?? HttpResponse.json({ id: params.id, sites: [], site_count: 0 })),
  http.delete(`${B}/gis/networks/:id/sites/:siteId`, ({ params }) => guard() ?? HttpResponse.json({ id: params.id, sites: [], site_count: 0 })),
  http.put(`${B}/gis/layers`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { layers: unknown[] };
    return HttpResponse.json(b.layers);
  }),
  http.get(`${B}/gis/route`, () => guard() ?? HttpResponse.json({
    network_id: '', provider: 'osm', start: { lat: 32.9, lon: 13.2 }, stops: [], total_m: 0,
    navigation_link: '', sites_without_coordinates: 0,
  })),
  http.post(`${B}/gis/field-collections`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({
      id: crypto.randomUUID(), client_id: b.client_id, site_id: b.site_id,
      geofence_status: 'unknown', distance_m: null, state: 'pending', replayed: false,
      created_at: new Date().toISOString(),
    }, { status: 201 });
  }),
  http.get(`${B}/gis/field-collections`, () => guard() ?? HttpResponse.json([])),
  http.post(`${B}/gis/field-collections/:id/review`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: params.id, state: b.state });
  }),
  http.get(`${B}/gis/report`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (new URL(request.url).searchParams.get('format') === 'csv') {
      return new HttpResponse('project_code,network_code,site_code\n', { headers: { 'Content-Type': 'text/csv' } });
    }
    return HttpResponse.json({ rows: [] });
  }),
  http.post(`${B}/gis/ai-drafts`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({
      id: crypto.randomUUID(), state: 'draft', prompt: b.prompt,
      draft: { findings: [], applied: false }, created_at: new Date().toISOString(),
    }, { status: 201 });
  }),
  http.post(`${B}/gis/ai-drafts/:id/decide`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: params.id, state: b.state, draft: { applied: false } });
  }),
];
