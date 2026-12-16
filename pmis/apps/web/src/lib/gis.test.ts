import { describe, expect, it } from 'vitest';
import { geofenceOf, isCollectionPayload, visibleLayers, type GisLayerDef } from './gis';

const layer = (code: string, sort: number, extra: Partial<GisLayerDef> = {}): GisLayerDef => ({
  code, name_en: code, name_ar: null, kind: code, visible_default: true,
  min_zoom: 0, max_zoom: 19, opacity: 1, color: '#0f766e', sort_order: sort, is_active: true, ...extra,
});

describe('GIS network layer helpers (0.15.12308)', () => {
  it('shows active layers in zoom range, honouring the person toggle over the default', () => {
    const layers = [layer('sites', 20), layer('networks', 10), layer('field', 60, { visible_default: false }), layer('tasks', 30, { min_zoom: 10 })];
    expect(visibleLayers(layers, 6, {}).map((l) => l.code)).toEqual(['networks', 'sites']);
    expect(visibleLayers(layers, 12, { sites: false, field: true }).map((l) => l.code)).toEqual(['networks', 'tasks', 'field']);
  });

  it('judges the geofence on the device; no coordinates is unknown, never inside', () => {
    const site = { latitude: 32.9, longitude: 13.2 };
    expect(geofenceOf(site, { lat: 32.9005, lon: 13.2005 }, 500)).toBe('inside');
    expect(geofenceOf(site, { lat: 33.1, lon: 13.4 }, 500)).toBe('outside');
    expect(geofenceOf({ latitude: null, longitude: null }, { lat: 32.9, lon: 13.2 }, 500)).toBe('unknown');
  });

  it('accepts only a complete offline collection payload', () => {
    expect(isCollectionPayload({ client_id: 'c1', site_id: 's1', latitude: 1, longitude: 2 })).toBe(true);
    expect(isCollectionPayload({ site_id: 's1' })).toBe(false);
    expect(isCollectionPayload(undefined)).toBe(false);
  });
});
