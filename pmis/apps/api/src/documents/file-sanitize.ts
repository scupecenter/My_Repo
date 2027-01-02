import { Worker } from 'node:worker_threads';
import { inflateSync } from 'node:zlib';
import { unzipSync, zipSync } from 'fflate';
import { loadSharp } from '../common/thumbs';

/**
 * File sanitising before storage (file protection item 6, Ahmed 2026-12-16): EXIF/GPS stripping with image
 * re-encode, content disarm and reconstruction (CDR) for PDF and OOXML (docx/xlsx/pptx) and SVG metadata
 * removal, all inside an isolated worker thread with hard resource limits (memory, wall clock, concurrency,
 * input size, pixel count, archive entries/expansion). The capture date and the GPS point are read by the
 * caller from the ORIGINAL bytes and kept as database metadata; the stored bytes carry none of it.
 *
 * Every knob is a Settings key (`files.*`, migration 12241, door file_protection_settings_json /
 * admin_save_file_protection); the defaults below are the safest complete set and are also the SQL defaults.
 * A file that cannot be sanitised is refused (on_sanitize_failure=reject, the default) rather than stored
 * with its metadata and active content intact.
 */
export interface FileSanitizeSettings {
  strip_image_metadata: boolean;
  image_reencode: boolean;
  image_quality: number;
  image_max_pixels: number;
  keep_icc_profile: boolean;
  heic_policy: 'scrub_gps' | 'reject' | 'keep';
  pdf_cdr: boolean;
  pdf_remove_external_links: boolean;
  pdf_object_stream_policy: 'reject_if_dangerous' | 'reject_all' | 'allow';
  ooxml_cdr: boolean;
  ooxml_remove_external_rels: boolean;
  ooxml_remove_doc_props: boolean;
  svg_strip_metadata: boolean;
  worker_isolation: boolean;
  worker_timeout_ms: number;
  worker_memory_mb: number;
  max_concurrent: number;
  max_input_mb: number;
  zip_max_entries: number;
  zip_max_uncompressed_mb: number;
  zip_max_ratio: number;
  on_sanitize_failure: 'reject' | 'keep_original';
  keep_geo_in_db: boolean;
}

export const FILE_SANITIZE_DEFAULTS: FileSanitizeSettings = {
  strip_image_metadata: true,
  image_reencode: true,
  image_quality: 90,
  image_max_pixels: 100_000_000,
  keep_icc_profile: false,
  heic_policy: 'scrub_gps',
  pdf_cdr: true,
  pdf_remove_external_links: true,
  pdf_object_stream_policy: 'reject_if_dangerous',
  ooxml_cdr: true,
  ooxml_remove_external_rels: true,
  ooxml_remove_doc_props: true,
  svg_strip_metadata: true,
  worker_isolation: true,
  worker_timeout_ms: 30_000,
  worker_memory_mb: 512,
  max_concurrent: 2,
  max_input_mb: 256,
  zip_max_entries: 5_000,
  zip_max_uncompressed_mb: 512,
  zip_max_ratio: 100,
  on_sanitize_failure: 'reject',
  keep_geo_in_db: true,
};

const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, d: number, lo: number, hi: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d;
const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : d;

/** Settings from the `files.sanitize` jsonb value (or anything): unknown/missing keys take the safe default, numbers are clamped. */
export function fileSanitizeSettings(raw: unknown): FileSanitizeSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = FILE_SANITIZE_DEFAULTS;
  return {
    strip_image_metadata: bool(r.strip_image_metadata, d.strip_image_metadata),
    image_reencode: bool(r.image_reencode, d.image_reencode),
    image_quality: num(r.image_quality, d.image_quality, 40, 100),
    image_max_pixels: num(r.image_max_pixels, d.image_max_pixels, 1_000_000, 400_000_000),
    keep_icc_profile: bool(r.keep_icc_profile, d.keep_icc_profile),
    heic_policy: pick(r.heic_policy, ['scrub_gps', 'reject', 'keep'] as const, d.heic_policy),
    pdf_cdr: bool(r.pdf_cdr, d.pdf_cdr),
    pdf_remove_external_links: bool(r.pdf_remove_external_links, d.pdf_remove_external_links),
    pdf_object_stream_policy: pick(r.pdf_object_stream_policy, ['reject_if_dangerous', 'reject_all', 'allow'] as const, d.pdf_object_stream_policy),
    ooxml_cdr: bool(r.ooxml_cdr, d.ooxml_cdr),
    ooxml_remove_external_rels: bool(r.ooxml_remove_external_rels, d.ooxml_remove_external_rels),
    ooxml_remove_doc_props: bool(r.ooxml_remove_doc_props, d.ooxml_remove_doc_props),
    svg_strip_metadata: bool(r.svg_strip_metadata, d.svg_strip_metadata),
    worker_isolation: bool(r.worker_isolation, d.worker_isolation),
    worker_timeout_ms: num(r.worker_timeout_ms, d.worker_timeout_ms, 1_000, 300_000),
    worker_memory_mb: num(r.worker_memory_mb, d.worker_memory_mb, 64, 4_096),
    max_concurrent: num(r.max_concurrent, d.max_concurrent, 1, 16),
    max_input_mb: num(r.max_input_mb, d.max_input_mb, 1, 2_048),
    zip_max_entries: num(r.zip_max_entries, d.zip_max_entries, 10, 100_000),
    zip_max_uncompressed_mb: num(r.zip_max_uncompressed_mb, d.zip_max_uncompressed_mb, 1, 8_192),
    zip_max_ratio: num(r.zip_max_ratio, d.zip_max_ratio, 2, 10_000),
    on_sanitize_failure: pick(r.on_sanitize_failure, ['reject', 'keep_original'] as const, d.on_sanitize_failure),
    keep_geo_in_db: bool(r.keep_geo_in_db, d.keep_geo_in_db),
  };
}

export class SanitizeError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'SanitizeError';
    this.code = code;
  }
}

export interface SanitizeResult {
  bytes: Buffer;
  /** What was done, for the audit/meta record: exif_stripped, image_reencoded, pdf_cdr, ooxml_cdr, svg_stripped, heic_gps_scrubbed, unchanged. */
  actions: string[];
  original_bytes: number;
}

const IMAGE_EXTS = new Set(['jpg', 'png', 'gif', 'webp', 'tiff', 'heic', 'svg']);
const OOXML_EXTS = new Set(['docx', 'xlsx', 'pptx']);

/** True when this type is sanitised at all (video/text/mail keep their bytes; they carry no EXIF/CDR surface here). */
export const sanitizable = (ext: string): boolean => IMAGE_EXTS.has(ext) || ext === 'pdf' || OOXML_EXTS.has(ext);

// ------------------------------------------------------------------ images
async function sanitizeImage(bytes: Buffer, ext: string, s: FileSanitizeSettings): Promise<SanitizeResult> {
  if (!s.strip_image_metadata && !s.image_reencode) return { bytes, actions: ['unchanged'], original_bytes: bytes.length };
  if (ext === 'svg') return sanitizeSvg(bytes, s);
  if (ext === 'heic') {
    if (s.heic_policy === 'keep') return { bytes, actions: ['unchanged'], original_bytes: bytes.length };
    if (s.heic_policy === 'reject') throw new SanitizeError('heic_not_sanitizable', 'HEIC photos cannot be stripped of their location data on this server: send the photo as JPEG.');
    const scrubbed = scrubHeicExif(bytes);
    if (!scrubbed) throw new SanitizeError('heic_not_sanitizable', 'The HEIC photo could not be stripped of its location data: send the photo as JPEG.');
    return { bytes: scrubbed, actions: ['heic_gps_scrubbed', 'exif_stripped'], original_bytes: bytes.length };
  }
  const sharp = await loadSharp();
  if (!sharp) throw new SanitizeError('sanitizer_unavailable', 'The image processor is not available on this server: the file was not stored.');
  try {
    const meta = await sharp(bytes, { failOn: 'error', limitInputPixels: s.image_max_pixels }).metadata();
    if (!meta.width || !meta.height) throw new SanitizeError('image_unreadable', 'The image could not be read: it was not stored.');
    if (meta.width * meta.height > s.image_max_pixels) throw new SanitizeError('image_too_large_pixels', 'The image has too many pixels: it was not stored.');
    // rotate() bakes the EXIF orientation into the pixels; sharp writes no EXIF/XMP/IPTC unless asked, so the
    // re-encoded bytes carry no GPS, no camera serial, no capture time. ICC only when the admin keeps it.
    let img = sharp(bytes, { failOn: 'error', limitInputPixels: s.image_max_pixels, animated: ext === 'gif' || ext === 'webp' }).rotate();
    if (s.keep_icc_profile) img = img.keepIccProfile();
    const q = s.image_quality;
    if (ext === 'jpg') img = img.jpeg({ quality: q, mozjpeg: true });
    else if (ext === 'png') img = img.png({ compressionLevel: 9 });
    else if (ext === 'webp') img = img.webp({ quality: q });
    else if (ext === 'gif') img = img.gif();
    else if (ext === 'tiff') img = img.tiff({ compression: 'jpeg', quality: q });
    else throw new SanitizeError('image_unreadable', 'The image type cannot be re-encoded: it was not stored.');
    const out = await img.toBuffer();
    return { bytes: out, actions: ['exif_stripped', 'image_reencoded'], original_bytes: bytes.length };
  } catch (e) {
    if (e instanceof SanitizeError) throw e;
    throw new SanitizeError('image_unreadable', 'The image could not be processed safely: it was not stored.');
  }
}

function sanitizeSvg(bytes: Buffer, s: FileSanitizeSettings): SanitizeResult {
  if (!s.svg_strip_metadata) return { bytes, actions: ['unchanged'], original_bytes: bytes.length };
  let text = bytes.toString('utf8');
  const before = text;
  // metadata/title/desc can carry author, GPS and tool data; comments likewise. Scripts are already refused by sniff().
  text = text.replace(/<metadata[\s>][\s\S]*?<\/metadata\s*>/gi, '');
  text = text.replace(/<title[\s>][\s\S]*?<\/title\s*>/gi, '');
  text = text.replace(/<desc[\s>][\s\S]*?<\/desc\s*>/gi, '');
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/\s(?:sodipodi|inkscape|rdf|dc|cc):[a-zA-Z-]+="[^"]*"/g, '');
  // External references phone home when the SVG is viewed: drop foreignObject and any href/src that is not a
  // same-document fragment or an embedded raster data URI.
  text = text.replace(/<foreignObject[\s>][\s\S]*?<\/foreignObject\s*>/gi, '');
  text = text.replace(/\s(?:xlink:href|href|src)\s*=\s*("[^"]*"|'[^']*')/gi, (m, q: string) => {
    const v = q.slice(1, -1).trim();
    return v.startsWith('#') || /^data:image\/(png|jpeg|gif|webp);base64,/i.test(v) ? m : '';
  });
  if (/<script[\s>]|\son[a-z]+\s*=|javascript:/i.test(text)) throw new SanitizeError('svg_active_content', 'The SVG carries active content: it was not stored.');
  return { bytes: Buffer.from(text, 'utf8'), actions: text === before ? ['unchanged'] : ['svg_stripped'], original_bytes: bytes.length };
}

/**
 * HEIC cannot be decoded by sharp here, so its EXIF block is scrubbed in place, length-preserving (the box
 * structure and every offset stay valid): the GPS IFD entries and the identifying string values (make, model,
 * software, artist, maker note, XMP, serials) are zeroed inside the TIFF block that follows `Exif\0\0`.
 * Null when no EXIF block is found at all (nothing to scrub is fine: the caller decides by policy) — here a
 * missing block returns the bytes unchanged, a present but unreadable block returns null (refuse).
 */
export function scrubHeicExif(bytes: Buffer): Buffer | null {
  const at = bytes.indexOf(Buffer.from('Exif\0\0', 'latin1'));
  if (at < 0) return bytes;
  const tiff = at + 6;
  const out = Buffer.from(bytes);
  const order = out.toString('latin1', tiff, tiff + 2);
  const le = order === 'II';
  if (!le && order !== 'MM') return null;
  const u16 = (o: number): number => (le ? out.readUInt16LE(o) : out.readUInt16BE(o));
  const u32 = (o: number): number => (le ? out.readUInt32LE(o) : out.readUInt32BE(o));
  const SENSITIVE = new Set([0x010f, 0x0110, 0x0131, 0x013b, 0x02bc, 0x927c, 0xa431, 0xa432, 0xa433, 0xa434, 0xa435, 0x9c9b, 0x9c9c, 0x9c9d, 0x9c9e, 0x9c9f]);
  const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
  const zeroValue = (entry: number): void => {
    const type = u16(entry + 2);
    const count = u32(entry + 4);
    const size = (TYPE_SIZE[type] ?? 1) * count;
    if (size <= 4) out.fill(0, entry + 8, entry + 12);
    else {
      const off = tiff + u32(entry + 8);
      if (off >= tiff && off + size <= out.length) out.fill(0, off, off + size);
    }
  };
  const walk = (ifdRel: number, depth: number): boolean => {
    if (depth > 4) return false;
    const ifd = tiff + ifdRel;
    if (ifd < tiff || ifd + 2 > out.length) return false;
    const n = u16(ifd);
    if (n > 512 || ifd + 2 + n * 12 + 4 > out.length) return false;
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      const tag = u16(e);
      if (tag === 0x8825) {
        // GPS IFD: zero every entry value, then the pointer itself
        const gps = tiff + u32(e + 8);
        if (gps >= tiff && gps + 2 <= out.length) {
          const gn = u16(gps);
          if (gn <= 512 && gps + 2 + gn * 12 <= out.length) {
            for (let j = 0; j < gn; j++) zeroValue(gps + 2 + j * 12);
            out.fill(0, gps, gps + 2 + gn * 12);
          }
        }
        out.fill(0, e + 8, e + 12);
      } else if (tag === 0x8769 || tag === 0xa005) {
        walk(u32(e + 8), depth + 1);
      } else if (SENSITIVE.has(tag)) {
        zeroValue(e);
      }
    }
    return true;
  };
  try {
    if (u16(tiff + 2) !== 42) return null;
    if (!walk(u32(tiff + 4), 0)) return null;
  } catch {
    return null;
  }
  return out;
}

// ------------------------------------------------------------------ PDF CDR
/** Dictionary keys that execute, embed, launch or phone home. Renamed in place, same length, so every xref offset stays exact. */
const PDF_DANGEROUS = ['JavaScript', 'JS', 'OpenAction', 'AA', 'Launch', 'EmbeddedFiles', 'EF', 'RichMedia', 'SubmitForm', 'ImportData', 'SetOCGState', 'Rendition', 'Trans', 'GoToE', 'GoToR', 'Sound', 'Movie', 'AcroForm', 'XFA', 'Metadata', 'PieceInfo', 'Perms', 'Legal', 'Collection', 'NeedsRendering'];
const pdfKeyRe = (key: string): RegExp => new RegExp(`/${key}(?=[\\s/<>\\[\\](){}%])`, 'g');

function pdfDangerousIn(text: string, removeLinks: boolean): string[] {
  const keys = removeLinks ? [...PDF_DANGEROUS, 'URI'] : PDF_DANGEROUS;
  return keys.filter((k) => pdfKeyRe(k).test(text));
}

export function sanitizePdf(bytes: Buffer, s: FileSanitizeSettings): SanitizeResult {
  if (!s.pdf_cdr) return { bytes, actions: ['unchanged'], original_bytes: bytes.length };
  const head = bytes.subarray(0, 1024).toString('latin1');
  if (!head.includes('%PDF-')) throw new SanitizeError('pdf_unreadable', 'The PDF could not be read: it was not stored.');
  // An encrypted PDF cannot be inspected or disarmed: its streams and metadata stay hidden behind the
  // password, so it is refused rather than stored with active content nobody could check.
  if (/\/Encrypt(?=[\s/<>\[\](){}%])/.test(bytes.subarray(Math.max(0, bytes.length - 65536)).toString('latin1'))) {
    throw new SanitizeError('pdf_encrypted', 'This PDF is password-protected and cannot be checked or disarmed safely: send an unprotected copy.');
  }
  // Compressed object streams can hide the same keys from a byte scan: inflate each FlateDecode stream that
  // belongs to an object stream (or any stream, cheap at these sizes) and look inside before deciding.
  const latin = bytes.toString('latin1');
  let objStmDangerous = false;
  let objStmSeen = false;
  const streamRe = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(latin)) !== null) {
    const start = m.index + m[0].length;
    const end = latin.indexOf('endstream', start);
    if (end < 0) break;
    const dictStart = Math.max(0, latin.lastIndexOf('<<', m.index));
    const dict = latin.slice(dictStart, m.index);
    if (/\/ObjStm(?=[\s/<>\[\](){}%])/.test(dict)) objStmSeen = true;
    if (/\/FlateDecode(?=[\s/<>\[\](){}%])/.test(dict)) {
      try {
        const inflated = inflateSync(bytes.subarray(start, end), { maxOutputLength: 64 * 1024 * 1024 }).toString('latin1');
        if (pdfDangerousIn(inflated, s.pdf_remove_external_links).length > 0) objStmDangerous = true;
      } catch {
        /* an unreadable stream is left to the byte scan; a dangerous key outside it is still neutralised */
      }
    }
    streamRe.lastIndex = end + 9;
  }
  if (objStmSeen && s.pdf_object_stream_policy === 'reject_all') {
    throw new SanitizeError('pdf_object_stream', 'This PDF hides its structure in compressed object streams and cannot be disarmed safely: it was not stored.');
  }
  if (objStmDangerous && s.pdf_object_stream_policy !== 'allow') {
    throw new SanitizeError('pdf_active_content', 'This PDF carries active content inside compressed object streams and cannot be disarmed safely: it was not stored.');
  }
  // Length-preserving neutralisation outside streams: rename every dangerous key (/JavaScript -> /JxvaScript),
  // zero the XMP packet and the Info dictionary string values. Offsets, xref and stream lengths stay exact.
  const out = Buffer.from(bytes);
  const text = out.toString('latin1');
  const keys = s.pdf_remove_external_links ? [...PDF_DANGEROUS, 'URI'] : PDF_DANGEROUS;
  let changed = false;
  for (const key of keys) {
    for (const hit of text.matchAll(pdfKeyRe(key))) {
      const at = hit.index + 2; // second letter of the key name
      if (out[at] !== 0x78) { out[at] = 0x78; changed = true; } // 'x'
    }
  }
  const xmp = /<\?xpacket[\s\S]*?<\?xpacket end[^>]*\?>/g;
  for (const hit of text.matchAll(xmp)) {
    out.fill(0x20, hit.index, hit.index + hit[0].length);
    changed = true;
  }
  // Info dictionary values: /Title (..) /Author (..) /Creator /Producer /Keywords /Subject /CreationDate /ModDate
  const infoRe = /\/(Title|Author|Creator|Producer|Keywords|Subject|CreationDate|ModDate|Trapped)\s*(\((?:\\.|[^()\\])*\)|<[0-9A-Fa-f\s]*>)/g;
  for (const hit of text.matchAll(infoRe)) {
    const valueAt = hit.index + hit[0].length - hit[2]!.length;
    out.fill(0x20, valueAt + 1, valueAt + hit[2]!.length - 1);
    changed = true;
  }
  return { bytes: out, actions: changed ? ['pdf_cdr'] : ['unchanged'], original_bytes: bytes.length };
}

// ------------------------------------------------------------------ OOXML CDR
const OOXML_DROP = [
  /^docProps\/(core|app|custom)\.xml$/i,
  /\/embeddings\//i,
  /\/activeX\//i,
  /vbaproject\.bin$/i,
  /\/macros\//i,
  /customXml\//i,
  /\/oleObject[^/]*$/i,
];

export function sanitizeOoxml(bytes: Buffer, ext: string, s: FileSanitizeSettings): SanitizeResult {
  if (!s.ooxml_cdr) return { bytes, actions: ['unchanged'], original_bytes: bytes.length };
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(bytes));
  } catch {
    throw new SanitizeError('ooxml_unreadable', 'The document could not be opened safely: it was not stored.');
  }
  const names = Object.keys(entries);
  if (names.length > s.zip_max_entries) throw new SanitizeError('archive_too_many_entries', 'The document holds too many parts: it was not stored.');
  let total = 0;
  for (const n of names) total += entries[n]!.length;
  if (total > s.zip_max_uncompressed_mb * 1024 * 1024) throw new SanitizeError('archive_too_large_expanded', 'The document expands beyond the allowed size: it was not stored.');
  if (bytes.length > 0 && total / bytes.length > s.zip_max_ratio) throw new SanitizeError('archive_ratio', 'The document expands suspiciously (possible zip bomb): it was not stored.');
  const kept: Record<string, Uint8Array> = {};
  let changed = false;
  for (const name of names) {
    if (OOXML_DROP.some((re) => re.test(name)) && (s.ooxml_remove_doc_props || !/^docProps\//i.test(name))) { changed = true; continue; }
    let data = entries[name]!;
    if (/\.rels$/i.test(name)) {
      // A relationship to a part CDR removed (docProps, embeddings, macros) would leave a corrupt package,
      // and an external relationship phones home: both go, whatever the quote style or attribute order.
      const baseDir = name.replace(/_rels\/[^/]*\.rels$/i, '');
      const xml = Buffer.from(data).toString('utf8');
      const cleaned = xml.replace(/<Relationship\b[^>]*?(?:\/>|>[\s\S]*?<\/Relationship\s*>)/gi, (tag) => {
        const attr = (k: string): string => tag.match(new RegExp(`${k}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'))?.slice(1).find((v) => v !== undefined) ?? '';
        const target = attr('Target');
        const type = attr('Type');
        if (s.ooxml_remove_external_rels && /^external$/i.test(attr('TargetMode'))) return '';
        if (/\/(oleObject|activeX|vbaProject|externalLink|attachedTemplate|customXml|core-properties|extended-properties|custom-properties)$/i.test(type)) return '';
        if (target && !/^[a-z][a-z0-9+.-]*:/i.test(target)) {
          const resolved = target.startsWith('/') ? target.slice(1) : baseDir + target;
          const norm = resolved.split('/').reduce<string[]>((acc, seg) => (seg === '..' ? (acc.pop(), acc) : seg === '.' || seg === '' ? acc : [...acc, seg]), []).join('/');
          if (OOXML_DROP.some((re) => re.test(norm)) && (s.ooxml_remove_doc_props || !/^docProps\//i.test(norm))) return '';
          if (!names.includes(norm) && /\.(xml|bin|rels)$/i.test(norm) && OOXML_DROP.some((re) => re.test(norm))) return '';
        }
        return tag;
      });
      if (cleaned !== xml) { data = new Uint8Array(Buffer.from(cleaned, 'utf8')); changed = true; }
    }
    if (name === '[Content_Types].xml') {
      const xml = Buffer.from(data).toString('utf8');
      const cleaned = xml.replace(/<Override\b[^>]*?(?:\/>|>[\s\S]*?<\/Override\s*>)/gi, (tag) => {
        const part = (tag.match(/PartName\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.slice(1).find((v) => v !== undefined) ?? '').replace(/^\//, '');
        const ctype = tag.match(/ContentType\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.slice(1).find((v) => v !== undefined) ?? '';
        if (/(vbaProject|oleObject|activeX|customXml)/i.test(ctype)) return '';
        if (part && OOXML_DROP.some((re) => re.test(part)) && (s.ooxml_remove_doc_props || !/^docProps\//i.test(part))) return '';
        return tag;
      });
      if (cleaned !== xml) { data = new Uint8Array(Buffer.from(cleaned, 'utf8')); changed = true; }
    }
    kept[name] = data;
  }
  if (!kept['[Content_Types].xml']) throw new SanitizeError('ooxml_unreadable', 'The document could not be opened safely: it was not stored.');
  void ext;
  const out = Buffer.from(zipSync(kept, { level: 6 }));
  return { bytes: out, actions: changed ? ['ooxml_cdr'] : ['ooxml_cdr'], original_bytes: bytes.length };
}

// ------------------------------------------------------------------ entry + isolation
/** The in-process sanitiser. Callers use sanitizeFile(), which isolates this in a worker when settings say so. */
export async function sanitizeFileInProcess(bytes: Buffer, ext: string, s: FileSanitizeSettings): Promise<SanitizeResult> {
  if (bytes.length > s.max_input_mb * 1024 * 1024) throw new SanitizeError('file_too_large_to_sanitize', 'The file is larger than the sanitising limit: it was not stored.');
  if (IMAGE_EXTS.has(ext)) return sanitizeImage(bytes, ext, s);
  if (ext === 'pdf') return sanitizePdf(bytes, s);
  if (OOXML_EXTS.has(ext)) return sanitizeOoxml(bytes, ext, s);
  return { bytes, actions: ['unchanged'], original_bytes: bytes.length };
}

let running = 0;
const waiters: (() => void)[] = [];
async function acquire(max: number, timeoutMs: number): Promise<void> {
  if (running < max) { running += 1; return; }
  await new Promise<void>((resolve, reject) => {
    const wake = (): void => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => {
      const i = waiters.indexOf(wake);
      if (i >= 0) waiters.splice(i, 1); // a timed-out waiter must not later consume a release
      reject(new SanitizeError('sanitize_busy', 'Too many files are being processed at once: try again in a moment.'));
    }, timeoutMs);
    waiters.push(wake);
  });
  running += 1;
}
function release(): void {
  running -= 1;
  const next = waiters.shift();
  if (next) next();
}

const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  try {
    const mod = require(workerData.modulePath);
    const r = await mod.sanitizeFileInProcess(Buffer.from(workerData.bytes), workerData.ext, workerData.settings);
    parentPort.postMessage({ ok: true, bytes: r.bytes, actions: r.actions, original_bytes: r.original_bytes });
  } catch (e) {
    parentPort.postMessage({ ok: false, code: e && e.code ? e.code : 'sanitize_failed', message: e && e.message ? e.message : 'sanitising failed' });
  }
})();
`;

/**
 * Sanitise one upload before it is stored. With worker_isolation on (default) the parse/re-encode runs in a
 * worker thread capped at worker_memory_mb and killed at worker_timeout_ms, at most max_concurrent at once:
 * a crafted file that makes a parser expand, loop or allocate dies in the worker, never in the API process.
 * on_sanitize_failure=keep_original is the only way unsanitised bytes pass, and only when an admin chose it.
 */
export async function sanitizeFile(bytes: Buffer, ext: string, rawSettings?: unknown): Promise<SanitizeResult> {
  const s = fileSanitizeSettings(rawSettings);
  if (!sanitizable(ext)) return { bytes, actions: ['unchanged'], original_bytes: bytes.length };
  if (bytes.length > s.max_input_mb * 1024 * 1024) throw new SanitizeError('file_too_large_to_sanitize', 'The file is larger than the sanitising limit: it was not stored.');
  try {
    if (!s.worker_isolation) return await sanitizeFileInProcess(bytes, ext, s);
    await acquire(s.max_concurrent, s.worker_timeout_ms);
    try {
      return await new Promise<SanitizeResult>((resolve, reject) => {
        const worker = new Worker(WORKER_SOURCE, {
          eval: true,
          workerData: { modulePath: __filename, bytes, ext, settings: s },
          resourceLimits: { maxOldGenerationSizeMb: s.worker_memory_mb, maxYoungGenerationSizeMb: Math.max(16, Math.floor(s.worker_memory_mb / 8)) },
        });
        const timer = setTimeout(() => {
          void worker.terminate();
          reject(new SanitizeError('sanitize_timeout', 'Processing the file took too long and was stopped: it was not stored.'));
        }, s.worker_timeout_ms);
        worker.once('message', (msg: { ok: boolean; bytes?: Buffer; actions?: string[]; original_bytes?: number; code?: string; message?: string }) => {
          clearTimeout(timer);
          void worker.terminate();
          if (msg.ok && msg.bytes) resolve({ bytes: Buffer.from(msg.bytes), actions: msg.actions ?? [], original_bytes: msg.original_bytes ?? bytes.length });
          else reject(new SanitizeError(msg.code ?? 'sanitize_failed', msg.message ?? 'The file could not be processed safely: it was not stored.'));
        });
        worker.once('error', (e: Error) => {
          clearTimeout(timer);
          reject(new SanitizeError('sanitize_worker_failed', `Processing the file failed in isolation (${e.message.slice(0, 120)}): it was not stored.`));
        });
      });
    } finally {
      release();
    }
  } catch (e) {
    if (s.on_sanitize_failure === 'keep_original' && e instanceof SanitizeError && e.code !== 'file_too_large_to_sanitize') {
      return { bytes, actions: ['sanitize_failed_kept_original'], original_bytes: bytes.length };
    }
    throw e;
  }
}
