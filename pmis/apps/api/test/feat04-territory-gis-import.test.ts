import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseGeoJson, parseGpx, parseKml, parseNetworkFile, previewFeatures,
  siteHasCoordinates, validateTerritory, type Territory,
} from '../src/gis/territory';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312502_feat04_map_territory_gis_import.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312502_feat04_map_territory_gis_import/migration.sql'), 'utf8');

const other: Territory = {
  name: 'Other', bounds: { lat_min: 40, lat_max: 50, lon_min: 0, lon_max: 10 },
  outline: null, projection_note: '', centre: { lat: 45, lon: 5 },
};

describe('FEAT-04 map territory and GIS import', () => {
  it('accept: with a different territory saved, a site inside it has coordinates with no code change', () => {
    expect(siteHasCoordinates(45, 5, other)).toBe(true);
    expect(siteHasCoordinates(26, 17, other)).toBe(false);
    const checked = validateTerritory(other);
    expect('territory' in checked).toBe(true);
    expect('errors' in validateTerritory({ name: 'x', bounds: { lat_min: 50, lat_max: 40, lon_min: 0, lon_max: 1 } })).toBe(true);
  });

  it('accept: a KML with 100 lines loads, previews against the territory, and GeoJSON/GPX parse', () => {
    const placemarks = Array.from({ length: 100 }, (_, i) =>
      `<Placemark><name>line-${i}</name><LineString><coordinates>1,41 2,42</coordinates></LineString></Placemark>`).join('');
    const features = parseKml(`<kml><Document>${placemarks}</Document></kml>`);
    expect(features).toHaveLength(100);
    const preview = previewFeatures('kml', features, other);
    expect(preview.inside_territory).toBe(100);
    expect(parseGeoJson('{"type":"FeatureCollection","features":[{"type":"Feature","geometry":{"type":"Point","coordinates":[5,45]},"properties":{"name":"a"}}]}')).toHaveLength(1);
    expect(parseGpx('<gpx><wpt lat="45" lon="5"><name>a</name></wpt></gpx>')).toHaveLength(1);
    expect(() => parseNetworkFile('x.txt', Buffer.from(''))).toThrow('supported network files');
  });

  it('migration+mirror identical; gis_features, rollback, settings OFF, RLS definer', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'gis_features', 'gis_import_batches', 'gis_import_rollback',
      'site_has_coordinates', 'map.territory', '"enabled":false',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});
