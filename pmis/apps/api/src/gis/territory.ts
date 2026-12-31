/**
 * FEAT-04: the map territory is a setting, not a country baked into code, and
 * network files import into gis_features with preview, coordinate check and
 * rollback by batch. Formats: KML, KMZ, GeoJSON, GPX and Shapefile (zip with
 * .shp/.dbf). Every parser is original code over the file bytes; the API layer
 * previews first and commits only through the database door.
 */
import { inflateRawSync } from 'node:zlib';

export interface Territory {
  name: string;
  bounds: { lat_min: number; lat_max: number; lon_min: number; lon_max: number };
  outline: unknown;
  projection_note: string;
  centre: { lat: number; lon: number };
}

export const DEFAULT_TERRITORY: Territory = {
  name: 'Libya',
  bounds: { lat_min: 18, lat_max: 34.5, lon_min: 8, lon_max: 26 },
  outline: null,
  projection_note: '',
  centre: { lat: 26.3, lon: 17.2 },
};

export function validateTerritory(raw: unknown): { territory: Territory } | { errors: string[] } {
  const errors: string[] = [];
  const o = (raw ?? {}) as Record<string, unknown>;
  const b = (o.bounds ?? {}) as Record<string, unknown>;
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  const bounds = { lat_min: num(b.lat_min), lat_max: num(b.lat_max), lon_min: num(b.lon_min), lon_max: num(b.lon_max) };
  if (!(bounds.lat_min >= -90 && bounds.lat_max <= 90 && bounds.lat_min < bounds.lat_max)) errors.push('bounds latitude must satisfy -90 <= lat_min < lat_max <= 90');
  if (!(bounds.lon_min >= -180 && bounds.lon_max <= 180 && bounds.lon_min < bounds.lon_max)) errors.push('bounds longitude must satisfy -180 <= lon_min < lon_max <= 180');
  const name = typeof o.name === 'string' ? o.name.trim() : '';
  if (!name || name.length > 120) errors.push('name is required (at most 120 characters)');
  const centreRaw = (o.centre ?? {}) as Record<string, unknown>;
  const centre = { lat: num(centreRaw.lat), lon: num(centreRaw.lon) };
  if (Number.isNaN(centre.lat) || Number.isNaN(centre.lon)) {
    centre.lat = (bounds.lat_min + bounds.lat_max) / 2;
    centre.lon = (bounds.lon_min + bounds.lon_max) / 2;
  }
  if (o.outline !== null && o.outline !== undefined) {
    const outline = o.outline as { type?: unknown };
    if (typeof outline !== 'object' || !['Polygon', 'MultiPolygon', 'Feature', 'FeatureCollection'].includes(String(outline.type))) {
      errors.push('outline is a GeoJSON Polygon, MultiPolygon, Feature or FeatureCollection');
    }
  }
  if (errors.length) return { errors };
  return {
    territory: {
      name, bounds, outline: o.outline ?? null,
      projection_note: typeof o.projection_note === 'string' ? o.projection_note.slice(0, 500) : '',
      centre,
    },
  };
}

/** The one coordinate rule, identical to the SQL site_has_coordinates(lat, lon). */
export function siteHasCoordinates(lat: number | null, lon: number | null, t: Territory): boolean {
  return lat !== null && lon !== null
    && lat > t.bounds.lat_min && lat < t.bounds.lat_max
    && lon > t.bounds.lon_min && lon < t.bounds.lon_max;
}

export interface GisFeatureInput {
  geometry: { type: string; coordinates: unknown };
  properties: Record<string, unknown>;
}

export interface ImportPreview {
  format: string;
  features: GisFeatureInput[];
  total: number;
  inside_territory: number;
  outside_territory: number;
  errors: string[];
}

function coordsOf(geometry: { type: string; coordinates: unknown }): [number, number][] {
  const out: [number, number][] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v) && v.length >= 2 && typeof v[0] === 'number' && typeof v[1] === 'number') {
      out.push([v[0], v[1]]);
    } else if (Array.isArray(v)) v.forEach(walk);
  };
  walk(geometry.coordinates);
  return out;
}

export function previewFeatures(format: string, features: GisFeatureInput[], t: Territory): ImportPreview {
  const errors: string[] = [];
  let inside = 0;
  features.forEach((f, i) => {
    const pts = coordsOf(f.geometry);
    if (!pts.length) { errors.push(`feature ${i + 1} has no coordinates`); return; }
    if (pts.some(([lon, lat]) => siteHasCoordinates(lat, lon, t))) inside++;
  });
  return {
    format, features, total: features.length,
    inside_territory: inside, outside_territory: features.length - inside, errors,
  };
}

const numList = (s: string): [number, number][] => s.trim().split(/\s+/)
  .map((p) => p.split(',').map(Number))
  .filter((p) => p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
  .map((p) => [p[0]!, p[1]!] as [number, number]);

/** KML Placemarks: Point, LineString and Polygon, with the placemark name as a property. */
export function parseKml(text: string): GisFeatureInput[] {
  const features: GisFeatureInput[] = [];
  for (const block of text.split(/<Placemark[\s>]/).slice(1)) {
    const name = /<name>([^<]*)<\/name>/.exec(block)?.[1]?.trim() ?? '';
    const props: Record<string, unknown> = name ? { name } : {};
    const point = /<Point>[\s\S]*?<coordinates>([^<]+)<\/coordinates>/.exec(block);
    const line = /<LineString>[\s\S]*?<coordinates>([^<]+)<\/coordinates>/.exec(block);
    const polygon = /<Polygon>[\s\S]*?<coordinates>([^<]+)<\/coordinates>/.exec(block);
    if (point) {
      const pts = numList(point[1]!);
      if (pts.length) features.push({ geometry: { type: 'Point', coordinates: pts[0] }, properties: props });
    } else if (line) {
      const pts = numList(line[1]!);
      if (pts.length >= 2) features.push({ geometry: { type: 'LineString', coordinates: pts }, properties: props });
    } else if (polygon) {
      const pts = numList(polygon[1]!);
      if (pts.length >= 3) features.push({ geometry: { type: 'Polygon', coordinates: [pts] }, properties: props });
    }
  }
  return features;
}

/** GPX waypoints and tracks. */
export function parseGpx(text: string): GisFeatureInput[] {
  const features: GisFeatureInput[] = [];
  for (const m of text.matchAll(/<wpt[^>]*lat="([\d.-]+)"[^>]*lon="([\d.-]+)"[^>]*>([\s\S]*?)<\/wpt>/g)) {
    const name = /<name>([^<]*)<\/name>/.exec(m[3]!)?.[1]?.trim() ?? '';
    features.push({
      geometry: { type: 'Point', coordinates: [Number(m[2]), Number(m[1])] },
      properties: name ? { name } : {},
    });
  }
  for (const track of text.split(/<trk[\s>]/).slice(1)) {
    const pts: [number, number][] = [];
    for (const m of track.matchAll(/<trkpt[^>]*lat="([\d.-]+)"[^>]*lon="([\d.-]+)"/g)) {
      pts.push([Number(m[2]), Number(m[1])]);
    }
    if (pts.length >= 2) {
      const name = /<name>([^<]*)<\/name>/.exec(track)?.[1]?.trim() ?? '';
      features.push({ geometry: { type: 'LineString', coordinates: pts }, properties: name ? { name } : {} });
    }
  }
  return features;
}

/** GeoJSON FeatureCollection, Feature or bare geometry. */
export function parseGeoJson(text: string): GisFeatureInput[] {
  const parsed = JSON.parse(text) as Record<string, unknown>;
  const one = (f: Record<string, unknown>): GisFeatureInput | null => {
    const geometry = (f.type === 'Feature' ? f.geometry : f) as { type?: unknown; coordinates?: unknown } | null;
    if (!geometry || typeof geometry.type !== 'string' || geometry.coordinates === undefined) return null;
    return {
      geometry: { type: geometry.type, coordinates: geometry.coordinates },
      properties: (f.properties as Record<string, unknown>) ?? {},
    };
  };
  if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) {
    return (parsed.features as Record<string, unknown>[]).map(one).filter((f): f is GisFeatureInput => f !== null);
  }
  const single = one(parsed);
  return single ? [single] : [];
}

/** ZIP entries by local-header walk (stored and deflate), enough for KMZ and Shapefile zips. */
export function unzipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let off = 0;
  while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
    const method = buf.readUInt16LE(off + 8);
    const size = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const name = buf.toString('utf8', off + 30, off + 30 + nameLen);
    const dataStart = off + 30 + nameLen + extraLen;
    const data = buf.subarray(dataStart, dataStart + size);
    entries.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    off = dataStart + size;
  }
  return entries;
}

/** Shapefile .shp records: Point (1), PolyLine (3) and Polygon (5); .dbf attributes by record order. */
export function parseShapefile(shp: Buffer, dbf: Buffer | null): GisFeatureInput[] {
  const attrs = dbf ? parseDbf(dbf) : [];
  const features: GisFeatureInput[] = [];
  let off = 100;
  let index = 0;
  while (off + 8 <= shp.length) {
    const words = shp.readInt32BE(off + 4);
    const start = off + 8;
    const shapeType = shp.readInt32LE(start);
    const props = attrs[index] ?? {};
    if (shapeType === 1) {
      features.push({
        geometry: { type: 'Point', coordinates: [shp.readDoubleLE(start + 4), shp.readDoubleLE(start + 12)] },
        properties: props,
      });
    } else if (shapeType === 3 || shapeType === 5) {
      const parts = shp.readInt32LE(start + 36);
      const points = shp.readInt32LE(start + 40);
      const partIndex: number[] = [];
      for (let i = 0; i < parts; i++) partIndex.push(shp.readInt32LE(start + 44 + i * 4));
      const ptsStart = start + 44 + parts * 4;
      const all: [number, number][] = [];
      for (let i = 0; i < points; i++) {
        all.push([shp.readDoubleLE(ptsStart + i * 16), shp.readDoubleLE(ptsStart + i * 16 + 8)]);
      }
      const rings = partIndex.map((from, i) => all.slice(from, partIndex[i + 1] ?? all.length));
      features.push(shapeType === 5
        ? { geometry: { type: 'Polygon', coordinates: rings }, properties: props }
        : { geometry: { type: rings.length > 1 ? 'MultiLineString' : 'LineString', coordinates: rings.length > 1 ? rings : rings[0] }, properties: props });
    }
    off = start + words * 2;
    index++;
  }
  return features;
}

function parseDbf(dbf: Buffer): Record<string, unknown>[] {
  const count = dbf.readUInt32LE(4);
  const headerLen = dbf.readUInt16LE(8);
  const recordLen = dbf.readUInt16LE(10);
  const fields: { name: string; length: number }[] = [];
  for (let off = 32; off + 32 <= headerLen && dbf[off] !== 0x0d; off += 32) {
    fields.push({
      name: dbf.toString('ascii', off, off + 11).replace(/\0.*$/, ''),
      length: dbf[off + 16]!,
    });
  }
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < count; i++) {
    const base = headerLen + i * recordLen + 1;
    const row: Record<string, unknown> = {};
    let cursor = base;
    for (const f of fields) {
      row[f.name] = dbf.toString('utf8', cursor, cursor + f.length).trim();
      cursor += f.length;
    }
    rows.push(row);
  }
  return rows;
}

/** One entry point by file name: .kml, .kmz, .geojson/.json, .gpx, .zip (shapefile). */
export function parseNetworkFile(filename: string, content: Buffer): { format: string; features: GisFeatureInput[] } {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.kml')) return { format: 'kml', features: parseKml(content.toString('utf8')) };
  if (lower.endsWith('.gpx')) return { format: 'gpx', features: parseGpx(content.toString('utf8')) };
  if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
    return { format: 'geojson', features: parseGeoJson(content.toString('utf8')) };
  }
  if (lower.endsWith('.kmz')) {
    const entries = unzipEntries(content);
    const kml = [...entries.entries()].find(([n]) => n.toLowerCase().endsWith('.kml'));
    if (!kml) throw new Error('the KMZ carries no .kml document');
    return { format: 'kmz', features: parseKml(kml[1].toString('utf8')) };
  }
  if (lower.endsWith('.zip')) {
    const entries = unzipEntries(content);
    const shp = [...entries.entries()].find(([n]) => n.toLowerCase().endsWith('.shp'));
    if (!shp) throw new Error('the zip carries no .shp shapefile');
    const dbf = [...entries.entries()].find(([n]) => n.toLowerCase().endsWith('.dbf'));
    return { format: 'shapefile', features: parseShapefile(shp[1], dbf ? dbf[1] : null) };
  }
  throw new Error('supported network files: KML, KMZ, GeoJSON, GPX, Shapefile zip');
}
