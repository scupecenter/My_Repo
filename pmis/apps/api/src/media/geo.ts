/**
 * Media geotag view of the shared EXIF reader (ENG-21, `media/exif-reader.ts`): the point, altitude, GPS time, make, model, pixel size and media kind of an
 * image. The parser lives in one place; this keeps the names and the answers the geotag code and its tests already use.
 */
import { readExif, type GeoCfg, type GeoMeta } from './exif-reader';

export { distanceM } from './exif-reader';
export type { GeoCfg, GeoMeta, MediaKind } from './exif-reader';

export function readMediaGeo(data: Buffer, mime: string, cfg: GeoCfg): GeoMeta {
  const f = readExif(data, mime, cfg);
  return { lat: f.lat, lon: f.lon, alt_m: f.alt_m, taken_at: f.taken_at, source: f.source, media_kind: f.media_kind, make: f.make, model: f.model, width_px: f.width_px, height_px: f.height_px };
}
