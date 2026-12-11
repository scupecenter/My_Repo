import { useUiFeatures, type UiFeatures } from './uiFeatures';

/** Contract 0.15.341 (migration 0412): the site map on real tiles, a section of the interface features (Settings > Screens > Map). Off by default. */
/** Contract 0.15.9635 (migration 9635, audit gap #11): Google Maps as a settings option next to the self-hosted tiles. */
export type GoogleTileSource = 'self_hosted' | 'google';
export type GoogleLayer = 'roadmap' | 'satellite';
export type GeocodingProvider = 'none' | 'google';
export type UiMap = UiFeatures['map'] & {
  tile_source: GoogleTileSource;
  google_enabled: boolean;
  google_layer: GoogleLayer;
  geocoding_provider: GeocodingProvider;
  google_region: string;
};
export const MAP_SEED: UiMap = { enabled: false, tile_url: '', min_zoom: 0, max_zoom: 18, attribution: '', center_lat: 32.9, center_lon: 13.2, default_zoom: 6, weather_mode: 'off', weather_note_en: '', weather_note_ar: '', route_link_url: '', tile_source: 'self_hosted', google_enabled: false, google_layer: 'roadmap', geocoding_provider: 'none', google_region: '' };

export function useMapSettings(): UiMap {
  const d = useUiFeatures().map as Partial<UiMap> | undefined;
  return { ...MAP_SEED, ...d };
}

/** True when the tile layer can be drawn: the switch is on and an address is set. Without it the outline map stays. */
export const tilesOn = (m: UiMap) => m.enabled && m.tile_url !== '';

/** True when the Google tile layer can be drawn: the switch is on, Google is the chosen tile source, and the server says Google is available (on, with a key). */
export const googleTilesOn = (m: UiMap, s: { available: boolean }) => m.enabled && m.tile_source === 'google' && s.available;

/** True when an address can be looked up through Google: the switch is on, Google is the chosen geocoding provider, and the server says Google is available. */
export const geocodingOn = (m: UiMap, s: { available: boolean }) => m.enabled && m.geocoding_provider === 'google' && s.available;
