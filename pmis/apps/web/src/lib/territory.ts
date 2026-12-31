/**
 * FEAT-04 (web): the territory outline registers at run time from the
 * map.territory setting; the bundled outline is only the shipped default.
 */
export interface TerritoryBounds { lat_min: number; lat_max: number; lon_min: number; lon_max: number }
export interface TerritorySetting {
  name: string; bounds: TerritoryBounds; outline: unknown;
  projection_note: string; centre: { lat: number; lon: number };
}

export function validCoordsIn(
  lat: number | null | undefined, lon: number | null | undefined, bounds: TerritoryBounds,
): boolean {
  return typeof lat === 'number' && typeof lon === 'number'
    && lat > bounds.lat_min && lat < bounds.lat_max
    && lon > bounds.lon_min && lon < bounds.lon_max;
}

/** Register the configured outline under its territory name; returns the map name to draw. */
export function registerTerritoryOutline(
  echartsLike: { registerMap: (name: string, geoJson: unknown) => void },
  territory: TerritorySetting,
  fallbackGeoJson: unknown,
): string {
  const name = territory.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'territory';
  const outline = territory.outline ?? fallbackGeoJson;
  const geoJson = (outline as { type?: string }).type === 'FeatureCollection'
    ? outline
    : { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: territory.name }, geometry: outline }] };
  echartsLike.registerMap(name, geoJson);
  return name;
}
