import { useUiFeatures, type UiFeatures } from './uiFeatures';

/** Contract 0.15.341 (migration 0412): the site map on real tiles, a section of the interface features (Settings > Screens > Map). Off by default. */
/** Contract 0.15.9635 (migration 9635, audit gap #11): Google Maps as a settings option next to the self-hosted tiles. */
export type GoogleTileSource = 'self_hosted' | 'google';
export type GoogleLayer = 'roadmap' | 'satellite';
export type GeocodingProvider = 'none' | 'google';
export type GisProvider = 'osm' | 'google';
export type UiMap = UiFeatures['map'] & {
  tile_source: GoogleTileSource;
  google_enabled: boolean;
  google_layer: GoogleLayer;
  geocoding_provider: GeocodingProvider;
  google_region: string;
  // ISDP-08 (migration 12308): the GIS network layer. OSM is the base provider; Google is
  // only the settings option above, with the admin-entered write-only key.
  gis_enabled: boolean;
  gis_provider: GisProvider;
  gis_layers_visible: string[];
  gis_cluster_radius_px: number;
  gis_geofence_radius_m: number;
  gis_field_collection_enabled: boolean;
  gis_offline_enabled: boolean;
  gis_require_geofence: boolean;
  gis_max_accuracy_m: number;
  gis_notify_on_collection: boolean;
  gis_ai_draft_enabled: boolean;
  gis_route_max_stops: number;
};
export const MAP_SEED: UiMap = { enabled: false, tile_url: '', min_zoom: 0, max_zoom: 18, attribution: '', center_lat: 32.9, center_lon: 13.2, default_zoom: 6, weather_mode: 'off', weather_note_en: '', weather_note_ar: '', route_link_url: '', tile_source: 'self_hosted', google_enabled: false, google_layer: 'roadmap', geocoding_provider: 'none', google_region: '', gis_enabled: true, gis_provider: 'osm', gis_layers_visible: ['networks', 'sites', 'tasks', 'geofence', 'field'], gis_cluster_radius_px: 48, gis_geofence_radius_m: 500, gis_field_collection_enabled: true, gis_offline_enabled: true, gis_require_geofence: false, gis_max_accuracy_m: 100, gis_notify_on_collection: true, gis_ai_draft_enabled: false, gis_route_max_stops: 50 };

export function useMapSettings(): UiMap {
  const d = useUiFeatures().map as Partial<UiMap> | undefined;
  return { ...MAP_SEED, ...d };
}

/** True when the tile layer can be drawn: the switch is on and an address is set. Without it the outline map stays. */
export const tilesOn = (m: UiMap) => m.enabled && m.tile_url !== '';

/** True when the Google tile layer can be drawn: the switch is on, Google is the chosen tile source, and the server says Google is available (on, with a key). */
export const googleTilesOn = (m: UiMap, s: { available: boolean }) => m.enabled && m.tile_source === 'google' && s.available;

/** True when the GIS network layer may draw: its switch is on (provider OSM by default). */
export const gisOn = (m: UiMap) => m.gis_enabled !== false;

/** True when an address can be looked up through Google: the switch is on, Google is the chosen geocoding provider, and the server says Google is available. */
export const geocodingOn = (m: UiMap, s: { available: boolean }) => m.enabled && m.geocoding_provider === 'google' && s.available;
