/**
 * ENG-21: THE EXIF reader. One parser for every photo path: document slots, QC snags, the media geotag scan, the photo stamp and the in-app camera record.
 * `readExif(bytes, mime, cfg?)` reads a photo once and returns everything the paths need: the capture date (DateTimeOriginal, then CreateDate, then DateTime,
 * as the camera's wall clock), the GPS point with altitude, GPS time and horizontal error, make, model, orientation, pixel size and the media kind (photo,
 * panorama, drone). `documents/exif.ts` (`readExifDate`) and `media/geo.ts` (`readMediaGeo`) are thin views over it and keep their old answers exactly.
 * Pure functions over the bytes, no dependency. A JPEG is read segment by segment up to the image data, a PNG for its size, a TIFF or HEIC for its Exif block.
 * A file that cannot be read gives an empty answer, never an error.
 */
export interface GeoCfg { panorama: boolean; panorama_min_ratio: number; panorama_min_width_px: number; drone_makes: string[] }
export type MediaKind = 'photo' | 'panorama' | 'drone';
export interface GeoMeta {
  lat: number | null; lon: number | null; alt_m: number | null; taken_at: string | null; source: 'exif' | 'none';
  media_kind: MediaKind; make: string | null; model: string | null; width_px: number | null; height_px: number | null;
}
export interface ExifFacts extends GeoMeta {
  /** The camera wall clock of the capture read as UTC (no time zone is in EXIF: see exifWallToInstant); null when there is none. */
  capture_wall: Date | null;
  /** EXIF orientation 1 to 8, or null. */
  orientation: number | null;
  /** GPSHPositioningError in metres when the camera wrote it, else null. */
  gps_error_m: number | null;
}
/** The default for a caller that does not care about panorama and drone detection (both off). */
export const NO_KIND_CFG: GeoCfg = { panorama: false, panorama_min_ratio: 2, panorama_min_width_px: 3000, drone_makes: [] };
const EMPTY: ExifFacts = { lat: null, lon: null, alt_m: null, taken_at: null, source: 'none', media_kind: 'photo', make: null, model: null, width_px: null, height_px: null, capture_wall: null, orientation: null, gps_error_m: null };

interface Tiff { little: boolean; u16: (o: number) => number; u32: (o: number) => number; at: number; b: Buffer }

function tiffAt(b: Buffer, t: number): Tiff | null {
  if (t < 0 || t + 8 > b.length) return null;
  const mark = b.toString('latin1', t, t + 2);
  if (mark !== 'II' && mark !== 'MM') return null;
  const little = mark === 'II';
  const u16 = (o: number): number => (little ? b.readUInt16LE(o) : b.readUInt16BE(o));
  const u32 = (o: number): number => (little ? b.readUInt32LE(o) : b.readUInt32BE(o));
  return u16(t + 2) === 42 ? { little, u16, u32, at: t, b } : null;
}

interface Entry { tag: number; type: number; count: number; valueAt: number }
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

function entries(x: Tiff, ifd: number): Entry[] {
  const out: Entry[] = [];
  const at = x.at + ifd;
  if (ifd < 0 || at + 2 > x.b.length) return out;
  const n = Math.min(x.u16(at), 300);
  for (let i = 0; i < n; i++) {
    const e = at + 2 + i * 12;
    if (e + 12 > x.b.length) break;
    const type = x.u16(e + 2), count = x.u32(e + 4);
    const size = (TYPE_SIZE[type] ?? 1) * count;
    const valueAt = size <= 4 ? e + 8 : x.at + x.u32(e + 8);
    if (valueAt < 0 || valueAt + size > x.b.length || count > 4096) continue;
    out.push({ tag: x.u16(e), type, count, valueAt });
  }
  return out;
}
const find = (es: Entry[], tag: number): Entry | undefined => es.find((e) => e.tag === tag);
const ascii = (x: Tiff, e: Entry | undefined): string | null => (e && e.type === 2 ? x.b.toString('latin1', e.valueAt, e.valueAt + e.count).replace(/\0.*$/s, '').trim() || null : null);
/** A date text of the capture tags: ASCII, 19 to 64 characters (the length the old date reader accepted). */
const dateText = (x: Tiff, e: Entry | undefined): string | null => (e && e.type === 2 && e.count >= 19 && e.count <= 64 ? x.b.toString('latin1', e.valueAt, e.valueAt + e.count - 1) : null);
const rational = (x: Tiff, e: Entry, i: number): number | null => {
  if (e.type !== 5 && e.type !== 10) return null;
  const o = e.valueAt + i * 8;
  if (o + 8 > x.b.length) return null;
  const den = x.u32(o + 4);
  return den === 0 ? null : x.u32(o) / den;
};
/** Degrees, minutes, seconds (three rationals) to decimal degrees. */
function dms(x: Tiff, e: Entry | undefined): number | null {
  if (!e || e.count < 3) return null;
  const d = rational(x, e, 0), m = rational(x, e, 1), s = rational(x, e, 2);
  return d === null || m === null || s === null ? null : d + m / 60 + s / 3600;
}

interface FromTiff { lat: number | null; lon: number | null; alt: number | null; gpsAt: string | null; make: string | null; model: string | null; wall: Date | null; orientation: number | null; gpsErr: number | null }
const NONE_TIFF: FromTiff = { lat: null, lon: null, alt: null, gpsAt: null, make: null, model: null, wall: null, orientation: null, gpsErr: null };

/** The capture wall clock: DateTimeOriginal, then CreateDate, then the IFD0 DateTime. A text that is not a plausible date reads as none. */
function wallOf(text: string | null | undefined): Date | null {
  const m = text ? /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text) : null;
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  if (y < 1990 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return Number.isNaN(date.getTime()) ? null : date;
}

function readTiff(b: Buffer, t: number): FromTiff {
  const out: FromTiff = { ...NONE_TIFF };
  const x = tiffAt(b, t);
  if (!x) return out;
  const ifd0 = entries(x, x.u32(t + 4));
  out.make = ascii(x, find(ifd0, 0x010f));
  out.model = ascii(x, find(ifd0, 0x0110));
  const or = find(ifd0, 0x0112);
  if (or && or.type === 3) { const v = x.u16(or.valueAt); out.orientation = v >= 1 && v <= 8 ? v : null; }
  let text: string | null = null;
  const ex = find(ifd0, 0x8769);
  if (ex) {
    const exif = entries(x, x.u32(ex.valueAt));
    text = dateText(x, find(exif, 0x9003)) ?? dateText(x, find(exif, 0x9004));
  }
  text = text ?? dateText(x, find(ifd0, 0x0132));
  out.wall = wallOf(text);
  const gp = find(ifd0, 0x8825);
  if (!gp) return out;
  const g = entries(x, x.u32(gp.valueAt));
  const la = dms(x, find(g, 2)), lo = dms(x, find(g, 4));
  const latRef = ascii(x, find(g, 1)), lonRef = ascii(x, find(g, 3));
  if (la !== null && lo !== null) {
    out.lat = latRef?.toUpperCase().startsWith('S') ? -la : la;
    out.lon = lonRef?.toUpperCase().startsWith('W') ? -lo : lo;
  }
  const altE = find(g, 6);
  if (altE) {
    const v = rational(x, altE, 0);
    const ref = find(g, 5);
    if (v !== null) out.alt = ref && x.b[ref.valueAt] === 1 ? -v : v;
  }
  const ts = find(g, 7), ds = ascii(x, find(g, 0x1d));
  if (ts && ts.count >= 3 && ds) {
    const h = rational(x, ts, 0), mi = rational(x, ts, 1), s = rational(x, ts, 2);
    const m = /^(\d{4}):(\d{2}):(\d{2})$/.exec(ds);
    if (h !== null && mi !== null && s !== null && m) {
      const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, mi, Math.floor(s)));
      if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 1990) out.gpsAt = d.toISOString();
    }
  }
  const he = find(g, 0x1f);
  if (he) { const v = rational(x, he, 0); if (v !== null && v >= 0 && v < 100000) out.gpsErr = v; }
  return out;
}

const XMP_HEAD = 'http://ns.adobe.com/xap/1.0/\0';
const xmpValue = (xmp: string, name: string): string | null => {
  const a = new RegExp(`${name}="([^"]*)"`).exec(xmp) ?? new RegExp(`<${name}>([^<]*)<`).exec(xmp);
  return a ? (a[1] as string).trim() : null;
};
const finiteIn = (v: string | null, lo: number, hi: number): number | null => {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

function readJpeg(b: Buffer, cfg: GeoCfg): ExifFacts {
  let p = 2;
  let tiff: FromTiff = { ...NONE_TIFF };
  let firstWall: Date | null | undefined;
  let xmp = '';
  let w: number | null = null, h: number | null = null;
  while (p + 4 <= b.length && b[p] === 0xff) {
    const marker = b[p + 1] as number;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { p += 2; continue; }
    if (marker === 0xda || marker === 0xd9) break;
    const len = b.readUInt16BE(p + 2);
    if (len < 2) break;
    const body = p + 4;
    if (marker === 0xe1 && body + 6 <= b.length && b.toString('latin1', body, body + 6) === 'Exif\0\0') {
      tiff = readTiff(b, body + 6);
      // the capture date is the one of the FIRST Exif block (the old date reader stopped there); the point and the rest are the last block's
      if (firstWall === undefined) firstWall = tiff.wall;
    } else if (marker === 0xe1 && b.toString('latin1', body, body + XMP_HEAD.length) === XMP_HEAD) xmp = b.toString('utf8', body + XMP_HEAD.length, Math.min(p + 2 + len, b.length));
    else if (marker >= 0xc0 && marker <= 0xc2 && body + 5 <= b.length) { h = b.readUInt16BE(body + 1); w = b.readUInt16BE(body + 3); }
    p += 2 + len;
  }
  return finish(tiff, firstWall ?? null, xmp, w, h, cfg);
}

function finish(tiff: FromTiff, wall: Date | null, xmp: string, w: number | null, h: number | null, cfg: GeoCfg): ExifFacts {
  let lat = tiff.lat, lon = tiff.lon, alt = tiff.alt;
  // drone XMP (the maker writes the point there as well, and sometimes only there)
  if ((lat === null || lon === null) && xmp) {
    const xl = finiteIn(xmpValue(xmp, 'drone-dji:GpsLatitude'), -90, 90), xo = finiteIn(xmpValue(xmp, 'drone-dji:GpsLongitude') ?? xmpValue(xmp, 'drone-dji:GpsLongtitude'), -180, 180);
    if (xl !== null && xo !== null) { lat = xl; lon = xo; }
  }
  if (alt === null && xmp) alt = finiteIn(xmpValue(xmp, 'drone-dji:AbsoluteAltitude'), -500, 99999);
  if (lat !== null && lon !== null && (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0))) { lat = null; lon = null; }
  const makeLc = (tiff.make ?? '').toLowerCase();
  const droneByMake = cfg.drone_makes.some((m) => m.trim() !== '' && makeLc.includes(m.trim().toLowerCase()));
  const drone = droneByMake || /xmlns:drone-[a-z]+=/i.test(xmp);
  const pano = cfg.panorama && (/equirectangular/i.test(xmpValue(xmp, 'GPano:ProjectionType') ?? '') || (w !== null && h !== null && h > 0 && w >= cfg.panorama_min_width_px && w / h >= cfg.panorama_min_ratio));
  return {
    lat, lon, alt_m: alt, taken_at: tiff.gpsAt, source: lat !== null && lon !== null ? 'exif' : 'none',
    media_kind: pano ? 'panorama' : drone ? 'drone' : 'photo', make: tiff.make, model: tiff.model, width_px: w, height_px: h,
    capture_wall: wall, orientation: tiff.orientation, gps_error_m: lat !== null && lon !== null ? tiff.gpsErr : null,
  };
}

function readPng(b: Buffer, cfg: GeoCfg): ExifFacts {
  const w = b.length >= 24 ? b.readUInt32BE(16) : null, h = b.length >= 24 ? b.readUInt32BE(20) : null;
  return finish({ ...NONE_TIFF }, null, '', w, h, cfg);
}

/** HEIC: the Exif item starts with a 4-byte offset, then the TIFF header. Look for the Exif marker, then a TIFF header just after it. Only the capture date and the camera are read. */
function readHeic(data: Buffer, cfg: GeoCfg): ExifFacts {
  const head = data.subarray(0, Math.min(data.length, 2 * 1024 * 1024));
  const marker = head.indexOf('Exif\0\0');
  const from = marker >= 0 ? marker + 6 : 0;
  for (const sig of ['MM\0*', 'II*\0']) {
    const i = head.indexOf(Buffer.from(sig, 'latin1'), from);
    if (i >= 0) {
      const t = readTiff(data, i);
      if (t.wall) return { ...finish({ ...NONE_TIFF }, t.wall, '', null, null, cfg), orientation: t.orientation };
    }
  }
  return { ...EMPTY };
}

/**
 * Everything the EXIF block of a photo says. `mime` only tells a bare TIFF from another file with the same header bytes; `cfg` (the media geotag setting)
 * decides panorama and drone detection and is optional: without it the media kind is `photo`.
 */
export function readExif(data: Buffer, mime = '', cfg: GeoCfg = NO_KIND_CFG): ExifFacts {
  try {
    if (data.length > 12 && data[0] === 0xff && data[1] === 0xd8) return readJpeg(data, cfg);
    if (data.length > 24 && data.toString('latin1', 1, 4) === 'PNG') return readPng(data, cfg);
    const head2 = data.toString('latin1', 0, 2);
    if (head2 === 'II' || head2 === 'MM') {
      const t = readTiff(data, 0);
      // the media geotag reads a bare TIFF only when it is declared as one; the capture date is read from the bytes either way
      const f = finish(t, t.wall, '', null, null, cfg);
      return /^image\/tiff$/i.test(mime) ? f : { ...EMPTY, capture_wall: t.wall, orientation: t.orientation, make: t.make, model: t.model };
    }
    if (data.length > 8 && data.toString('latin1', 4, 8) === 'ftyp') return readHeic(data, cfg);
  } catch {
    /* an unreadable block is an empty answer */
  }
  return { ...EMPTY };
}

/** Metres between two points (haversine). The same formula the list query uses to flag a photo far from its site. */
export function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = (d: number): number => (d * Math.PI) / 180;
  const s = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLon - aLon) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(s)));
}
