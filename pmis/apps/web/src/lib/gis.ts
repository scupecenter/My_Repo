/**
 * ISDP-08 (migration 12308): pure helpers of the GIS network layer (project -> network -> site).
 * Drawing stays with TileMap/SiteMap; these helpers only filter layers, judge the geofence
 * on the device before queueing, and shape the offline field-collection payload.
 */
export interface GisLayerDef {
  code: string;
  name_en: string;
  name_ar: string | null;
  kind: string;
  visible_default: boolean;
  min_zoom: number;
  max_zoom: number;
  opacity: number;
  color: string;
  sort_order: number;
  is_active: boolean;
}

export interface GisSite {
  id: string;
  site_code: string;
  name: string;
  name_ar: string | null;
  region_id: number;
  role: string;
  latitude: number | null;
  longitude: number | null;
  has_coordinates: boolean;
  overall_status: string;
  open_tasks: number;
  late_tasks: number;
  field_collections: number;
}

export interface GisNetwork {
  id: string;
  project_code: string;
  project_id: string | null;
  code: string;
  name_en: string;
  name_ar: string | null;
  kind: string;
  region_id: number | null;
  color: string;
  geometry: unknown;
  is_active: boolean;
  sort_order: number;
  row_version: number;
  site_count: number;
  sites: GisSite[];
}

export interface GisOverview {
  settings: Record<string, unknown>;
  projects: { id: string | null; code: string; name_en: string; name_ar: string | null; status: string }[];
  layers: GisLayerDef[];
  networks: GisNetwork[];
  summary: {
    networks: number; assigned_sites: number; unassigned_sites: number;
    sites_without_coordinates: number; open_tasks: number; late_tasks: number;
    field_pending: number; field_outside_geofence: number;
  };
  as_of: string;
}

/** Layers a person sees: active, in zoom range, and switched on (settings default, then their toggle). */
export function visibleLayers(layers: GisLayerDef[], zoom: number, toggled: Record<string, boolean>): GisLayerDef[] {
  return layers
    .filter((l) => l.is_active && zoom >= l.min_zoom && zoom <= l.max_zoom)
    .filter((l) => toggled[l.code] ?? l.visible_default)
    .sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code));
}

const rad = (d: number) => (d * Math.PI) / 180;
export function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(h));
}

export type GeofenceStatus = 'inside' | 'outside' | 'unknown';
export function geofenceOf(site: Pick<GisSite, 'latitude' | 'longitude'>, at: { lat: number; lon: number }, radiusM: number): GeofenceStatus {
  if (site.latitude === null || site.longitude === null) return 'unknown';
  return distanceM({ lat: site.latitude, lon: site.longitude }, at) <= radiusM ? 'inside' : 'outside';
}

export interface GisCollectionInput {
  client_id: string;
  network_id?: string | null;
  site_id: string;
  task_id?: string | null;
  kind: 'point' | 'coordinate_correction' | 'inspection' | 'note' | 'photo_note';
  latitude: number;
  longitude: number;
  accuracy_m?: number | null;
  payload?: Record<string, unknown>;
  captured_at: string;
}

/** The outbox payload of one field collection; client_id is the idempotency key on replay. */
export function collectionPayload(input: GisCollectionInput): Record<string, unknown> {
  return { ...input };
}

export function isCollectionPayload(p: Record<string, unknown> | undefined): p is Record<string, unknown> & GisCollectionInput {
  return !!p && typeof p.client_id === 'string' && typeof p.site_id === 'string'
    && typeof p.latitude === 'number' && typeof p.longitude === 'number';
}
