import { unzipSync } from 'fflate';

/**
 * Content-type check by magic bytes (ADR 0008, owner rule "security"). The name the user typed and the content type the browser sent are never
 * trusted: the type is decided from the bytes, and the stored extension comes from that decision.
 */
type RejectReason = 'empty' | 'executable' | 'archive' | 'macro' | 'script' | 'html' | 'unknown_type' | 'format_not_allowed' | 'too_many_files';

export interface Sniffed {
  /** Canonical lower-case extension: pdf, jpg, png, heic, gif, webp, tiff, xlsx, docx, pptx, eml, msg, svg, txt, webm, mp4, mov. */
  ext: string;
  mime: string;
  image: boolean;
  video: boolean;
}

export type SniffResult = ({ ok: true } & Sniffed) | { ok: false; reason: RejectReason; detail: string };

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  tiff: 'image/tiff',
  heic: 'image/heic',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  eml: 'message/rfc822',
  msg: 'application/vnd.ms-outlook',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  webm: 'video/webm',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
};
const IMAGE = new Set(['jpg', 'png', 'gif', 'webp', 'tiff', 'heic', 'svg']);
// Item 14 (2026-11-27): short field videos (item 14 of the 2026-11-27 batch); a video is never an image.
const VIDEO = new Set(['webm', 'mp4', 'mov']);
const MP4_BRANDS = new Set(['isom', 'iso2', 'iso5', 'mp41', 'mp42', 'avc1', 'mmp4', 'm4v ', 'qt  ']);

/** jpeg and jpg are one format. */
export const canonicalExt = (ext: string): string => {
  const e = ext.toLowerCase().replace(/^\./, '');
  return e === 'jpeg' ? 'jpg' : e === 'tif' ? 'tiff' : e;
};

const ok = (ext: string): SniffResult => ({ ok: true, ext, mime: MIME[ext] ?? 'application/octet-stream', image: IMAGE.has(ext), video: VIDEO.has(ext) });
const no = (reason: RejectReason, detail: string): SniffResult => ({ ok: false, reason, detail });

const startsWith = (b: Buffer, sig: number[], at = 0): boolean => b.length >= at + sig.length && sig.every((x, i) => b[at + i] === x);
const ascii = (b: Buffer, from: number, to: number): string => b.subarray(from, to).toString('latin1');

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);
const SCRIPTY = /<script[\s>]|\son[a-z]+\s*=|javascript:|vbscript:|<foreignobject|<iframe|<embed|<object|<link[\s>]|<!entity/i;
const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", tab: '\t', newline: '\n', colon: ':' };
/** XML parsers decode character references in attribute values, so `&#106;avascript:` is a javascript: URL to the
 *  browser while a plain text scan sees no scheme. Decode (repeatedly, for nested encodings) before scanning, and
 *  also scan with tab/newline removed, which URL parsing strips inside a scheme. */
function decodeEntities(text: string): string {
  let out = text;
  for (let round = 0; round < 3; round++) {
    const next = out.replace(/&#(x[0-9a-f]+|\d+);?/gi, (_m, body: string) => {
      const code = body[0]!.toLowerCase() === 'x' ? Number.parseInt(body.slice(1), 16) : Number.parseInt(body, 10); // the regex body is x.. or one digit minimum, so [0] always exists
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _m;
    }).replace(/&([a-z]+);/gi, (m, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? m);
    if (next === out) break;
    out = next;
  }
  return out;
}
const scripty = (text: string): boolean => {
  const decoded = decodeEntities(text);
  return SCRIPTY.test(decoded) || SCRIPTY.test(decoded.replace(/[\t\r\n]/g, ''));
};

// A binary image that also carries a web page or a script (a PNG/script polyglot: script appended after the image
// data or hidden in a text chunk) is refused, whatever its magic bytes say. The whole file is scanned, not only
// the head, and entity decoding applies as it does for SVG. Legitimate camera bytes do not contain these markers.
const IMAGE_POLYGLOT = /<script[\s>]|<html[\s>]|<!doctype\s+html|<body[\s>]|<svg[\s>]|<iframe|<foreignobject|javascript:|vbscript:|\son[a-z]+\s*=|<\?php/i;
function imageOk(data: Buffer, ext: string): SniffResult {
  const text = data.toString('latin1');
  if (IMAGE_POLYGLOT.test(text) || scripty(text)) return no('script', 'Images with embedded scripts or web pages are not accepted.');
  return ok(ext);
}

function sniffZip(data: Buffer): SniffResult {
  const names: string[] = [];
  try {
    unzipSync(new Uint8Array(data), { filter: (f) => { names.push(f.name); return false; } });
  } catch {
    return no('archive', 'Archives are not accepted.');
  }
  return zipNamesVerdict(names.filter((n) => n !== ''));
}

/** The Office-package verdict from entry names alone (shared by the in-memory and the streamed zip checks). */
function zipNamesVerdict(names: string[]): SniffResult {
  if (names.some((n) => n.startsWith('/') || n.includes('..') || n.includes('\\') || /^[a-z]:/i.test(n))) return no('archive', 'Archives with paths are not accepted.');
  if (!names.includes('[Content_Types].xml')) return no('archive', 'Archives are not accepted.');
  if (names.some((n) => /vbaproject\.bin$/i.test(n) || /\/macros\//i.test(n) || /vbadata\.xml$/i.test(n) || /\.(exe|dll|bat|cmd|js|vbs|ps1|sh|jar)$/i.test(n) || /^.*\/embeddings\/.*\.bin$/i.test(n))) {
    return no('macro', 'Documents with macros or embedded programs are not accepted.');
  }
  if (names.some((n) => n.startsWith('xl/'))) return ok('xlsx');
  if (names.some((n) => n.startsWith('word/'))) return ok('docx');
  if (names.some((n) => n.startsWith('ppt/'))) return ok('pptx');
  return no('archive', 'Archives are not accepted.');
}

/** Whole-file UTF-8 validation with a fatal decoder: malformed or overlong sequences are not text (byte scanning is not enough). */
function isValidUtf8(data: Buffer): boolean {
  const dec = new TextDecoder('utf-8', { fatal: true });
  try {
    for (let off = 0; off < data.length; off += 1048576) {
      dec.decode(data.subarray(off, Math.min(off + 1048576, data.length)), { stream: true });
    }
    dec.decode();
    return true;
  } catch {
    return false;
  }
}

function sniffText(data: Buffer): SniffResult {
  const head = data.subarray(0, 64 * 1024);
  if (head.includes(0)) return no('unknown_type', 'The file type is not recognised.');
  if (!isValidUtf8(data)) return no('unknown_type', 'The file type is not recognised.');
  const text = head.toString('utf8');
  const trimmed = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).trimStart();
  const lower = trimmed.slice(0, 2000).toLowerCase();
  if (/^<svg[\s>]/.test(lower) || (/^<\?xml/.test(lower) && /<svg[\s>]/.test(lower))) {
    // Scan the whole file, not only the head: a script after 64 KB is still a script.
    if (scripty(data.toString('utf8'))) return no('script', 'SVG files with scripts are not accepted.');
    return ok('svg');
  }
  if (/^(<!doctype\s+html|<html|<head|<body|<script|<iframe|<meta)/.test(lower) || /<script[\s>]/i.test(trimmed.slice(0, 5000))) {
    return no('html', 'Web pages and scripts are not accepted.');
  }
  // Server-script content is not plain text, whatever the name says: a .php upload used to pass
  // as txt and reach the messaging feature gate (403) instead of being refused as a file type
  // (422) like .exe (TEST2-20261218-57). The type check runs before every feature gate.
  if (/<\?php|<\?=|<%[@!=]|<jsp:/i.test(text)) {
    return no('script', 'Programs and scripts are not accepted.');
  }
  const headerLines = trimmed.split(/\r?\n/).slice(0, 40).filter((l) => /^(received|from|to|cc|bcc|subject|date|message-id|mime-version|return-path|delivered-to|content-type|x-[\w-]+|reply-to|in-reply-to|references):/i.test(l));
  if (headerLines.length >= 2 && /^(received|from|to|subject|date|message-id|mime-version|return-path|delivered-to|x-[\w-]+):/i.test(trimmed)) return ok('eml');
  // NUL-free valid UTF-8 that is not svg, html or eml is plain text (txt; csv content lands here too). Served as an
  // attachment with nosniff, so it has no execution path.
  return ok('txt');
}

// A script/program extension is refused by name too, before any feature gate sees the file:
// the bytes of a text script sniff as plain text, so content alone cannot refuse shell.php
// while shell.exe is refused by magic (TEST2-20261218-57). One central list for every door.
const SCRIPT_EXT = /\.(?:php\d?|phtml|phar|asp|aspx|ashx|asmx|jsp|jspx|cfm|py|pyc|rb|pl|pm|sh|bash|zsh|bat|cmd|ps1|psm1|js|mjs|cjs|ts|mts|cts|vbs|wsf|jar|war|exe|dll|com|scr|msi)$/i;

export function sniff(data: Buffer, fileName = ''): SniffResult {
  if (data.length === 0) return no('empty', 'The file is empty.');
  if (SCRIPT_EXT.test(fileName.trim())) return no('script', 'Programs and scripts are not accepted.');
  // programs and scripts
  if (startsWith(data, [0x4d, 0x5a]) || startsWith(data, [0x7f, 0x45, 0x4c, 0x46]) || startsWith(data, [0xfe, 0xed, 0xfa, 0xce]) || startsWith(data, [0xfe, 0xed, 0xfa, 0xcf]) ||
      startsWith(data, [0xce, 0xfa, 0xed, 0xfe]) || startsWith(data, [0xcf, 0xfa, 0xed, 0xfe]) || startsWith(data, [0xca, 0xfe, 0xba, 0xbe]) || startsWith(data, [0x23, 0x21])) {
    return no('executable', 'Programs and scripts are not accepted.');
  }
  if (data.subarray(0, 1024).includes('%PDF-')) return ok('pdf');
  if (startsWith(data, [0xff, 0xd8, 0xff])) return imageOk(data, 'jpg');
  if (startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return imageOk(data, 'png');
  if (ascii(data, 0, 4) === 'GIF8') return imageOk(data, 'gif');
  if (ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 12) === 'WEBP') return imageOk(data, 'webp');
  if (startsWith(data, [0x49, 0x49, 0x2a, 0x00]) || startsWith(data, [0x4d, 0x4d, 0x00, 0x2a])) return imageOk(data, 'tiff');
  if (ascii(data, 4, 8) === 'ftyp' && HEIC_BRANDS.has(ascii(data, 8, 12).toLowerCase())) return imageOk(data, 'heic');
  if (startsWith(data, [0x1a, 0x45, 0xdf, 0xa3])) return ok('webm');
  if (ascii(data, 4, 8) === 'ftyp' && MP4_BRANDS.has(ascii(data, 8, 12).toLowerCase())) return ascii(data, 8, 12).toLowerCase() === 'qt  ' ? ok('mov') : ok('mp4');
  if (startsWith(data, [0x50, 0x4b, 0x03, 0x04]) || startsWith(data, [0x50, 0x4b, 0x05, 0x06])) return sniffZip(data);
  if (ascii(data, 0, 4) === 'Rar!' || startsWith(data, [0x37, 0x7a, 0xbc, 0xaf]) || startsWith(data, [0x1f, 0x8b]) || ascii(data, 0, 3) === 'BZh' ||
      startsWith(data, [0xfd, 0x37, 0x7a, 0x58, 0x5a]) || ascii(data, 257, 262) === 'ustar') {
    return no('archive', 'Archives are not accepted.');
  }
  if (startsWith(data, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    // Compound files: Outlook messages are accepted; legacy Office files can carry macros and are not.
    return /\.msg$/i.test(fileName) ? ok('msg') : no('macro', 'Old Office files can carry macros and are not accepted.');
  }
  return sniffText(data);
}

/** The reason a sniffed type is not in the document's format list, or null when it is. */
export function formatAllowed(s: Sniffed, formats: string[]): boolean {
  const allowed = new Set(formats.map(canonicalExt));
  return allowed.has(s.ext);
}

/**
 * ARCH46-24 (12624): the same verdict as sniff(), for a file that arrived on disk by streaming, without loading it
 * whole into memory. Small files are read and sniffed exactly as before. A large file is judged from its head
 * magic, and the whole-file security scans still run over every byte, in chunks with an overlap so a marker split
 * across chunks is still seen: the image polyglot scan, the SVG script scan, whole-file UTF-8 validation for text,
 * and for a zip the entry names are read from the central directory (no entry is decompressed).
 */
export const SNIFF_IN_MEMORY_BYTES = 16 * 1024 * 1024;

export async function sniffFile(path: string, size: number, fileName = ''): Promise<SniffResult> {
  const { createReadStream, promises: fs } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { resolve, sep } = await import('node:path');
  // Only a file inside the OS temp area (the streaming-upload temp file) is ever sniffed from disk;
  // a path anywhere else is refused, never read.
  path = resolve(path);
  if (!path.startsWith(resolve(tmpdir()) + sep)) return no('unknown_type', 'The file type is not recognised.');
  if (!Number.isFinite(size) || size < 0) return no('unknown_type', 'The file type is not recognised.');
  size = Math.floor(size);
  if (size <= SNIFF_IN_MEMORY_BYTES) return sniff(await fs.readFile(path), fileName);
  const fh = await fs.open(path, 'r');
  let head: Buffer;
  try {
    head = Buffer.alloc(64 * 1024);
    const { bytesRead } = await fh.read(head, 0, head.length, 0);
    head = head.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
  if (SCRIPT_EXT.test(fileName.trim())) return no('script', 'Programs and scripts are not accepted.');
  if (startsWith(head, [0x4d, 0x5a]) || startsWith(head, [0x7f, 0x45, 0x4c, 0x46]) || startsWith(head, [0xfe, 0xed, 0xfa, 0xce]) || startsWith(head, [0xfe, 0xed, 0xfa, 0xcf]) ||
      startsWith(head, [0xce, 0xfa, 0xed, 0xfe]) || startsWith(head, [0xcf, 0xfa, 0xed, 0xfe]) || startsWith(head, [0xca, 0xfe, 0xba, 0xbe]) || startsWith(head, [0x23, 0x21])) {
    return no('executable', 'Programs and scripts are not accepted.');
  }
  if (head.subarray(0, 1024).includes('%PDF-')) return ok('pdf');
  const imageExt =
    startsWith(head, [0xff, 0xd8, 0xff]) ? 'jpg'
    : startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? 'png'
    : ascii(head, 0, 4) === 'GIF8' ? 'gif'
    : ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP' ? 'webp'
    : startsWith(head, [0x49, 0x49, 0x2a, 0x00]) || startsWith(head, [0x4d, 0x4d, 0x00, 0x2a]) ? 'tiff'
    : ascii(head, 4, 8) === 'ftyp' && HEIC_BRANDS.has(ascii(head, 8, 12).toLowerCase()) ? 'heic'
    : null;
  if (imageExt) {
    // The polyglot scan over every byte, chunked with overlap (markers are far shorter than the overlap).
    let carry = '';
    for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 })) {
      const text = carry + (chunk as Buffer).toString('latin1');
      if (IMAGE_POLYGLOT.test(text) || scripty(text)) return no('script', 'Images with embedded scripts or web pages are not accepted.');
      carry = text.slice(-8192);
    }
    return ok(imageExt);
  }
  if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return ok('webm');
  if (ascii(head, 4, 8) === 'ftyp' && MP4_BRANDS.has(ascii(head, 8, 12).toLowerCase())) return ascii(head, 8, 12).toLowerCase() === 'qt  ' ? ok('mov') : ok('mp4');
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04]) || startsWith(head, [0x50, 0x4b, 0x05, 0x06])) return sniffZipFile(path, size, fs);
  if (ascii(head, 0, 4) === 'Rar!' || startsWith(head, [0x37, 0x7a, 0xbc, 0xaf]) || startsWith(head, [0x1f, 0x8b]) || ascii(head, 0, 3) === 'BZh' ||
      startsWith(head, [0xfd, 0x37, 0x7a, 0x58, 0x5a]) || ascii(head, 257, 262) === 'ustar') {
    return no('archive', 'Archives are not accepted.');
  }
  if (startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return /\.msg$/i.test(fileName) ? ok('msg') : no('macro', 'Old Office files can carry macros and are not accepted.');
  }
  // Text: the head checks of sniffText, then whole-file UTF-8 validation and (for SVG) the script scan, streamed.
  if (head.includes(0)) return no('unknown_type', 'The file type is not recognised.');
  const headText = head.toString('utf8');
  const trimmed = (headText.charCodeAt(0) === 0xfeff ? headText.slice(1) : headText).trimStart();
  const lower = trimmed.slice(0, 2000).toLowerCase();
  const isSvg = /^<svg[\s>]/.test(lower) || (/^<\?xml/.test(lower) && /<svg[\s>]/.test(lower));
  if (!isSvg) {
    if (/^(<!doctype\s+html|<html|<head|<body|<script|<iframe|<meta)/.test(lower) || /<script[\s>]/i.test(trimmed.slice(0, 5000))) {
      return no('html', 'Web pages and scripts are not accepted.');
    }
    if (/<\?php|<\?=|<%[@!=]|<jsp:/i.test(headText)) return no('script', 'Programs and scripts are not accepted.');
  }
  const dec = new TextDecoder('utf-8', { fatal: true });
  let carry = '';
  try {
    for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 })) {
      const text = dec.decode(chunk as Buffer, { stream: true });
      if (isSvg) {
        const scanned = carry + text;
        if (scripty(scanned)) return no('script', 'SVG files with scripts are not accepted.');
        carry = scanned.slice(-8192);
      }
    }
    dec.decode();
  } catch {
    return no('unknown_type', 'The file type is not recognised.');
  }
  if (isSvg) return ok('svg');
  const headerLines = trimmed.split(/\r?\n/).slice(0, 40).filter((l) => /^(received|from|to|cc|bcc|subject|date|message-id|mime-version|return-path|delivered-to|content-type|x-[\w-]+|reply-to|in-reply-to|references):/i.test(l));
  if (headerLines.length >= 2 && /^(received|from|to|subject|date|message-id|mime-version|return-path|delivered-to|x-[\w-]+):/i.test(trimmed)) return ok('eml');
  return ok('txt');
}

/** Zip entry names from the central directory only; nothing is decompressed and no name is trusted as a path. */
async function sniffZipFile(path: string, size: number, fs: typeof import('node:fs').promises): Promise<SniffResult> {
  const fh = await fs.open(path, 'r');
  try {
    if (!Number.isFinite(size) || size < 22) return no('archive', 'Archives are not accepted.');
    const tailLen = size < 22 + 65535 ? Math.floor(size) : 22 + 65535;
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return no('archive', 'Archives are not accepted.');
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (cdSize > 64 * 1024 * 1024 || cdOffset + cdSize > size) return no('archive', 'Archives are not accepted.');
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOffset);
    const names: string[] = [];
    let off = 0;
    while (off + 46 <= cdSize && cd.readUInt32LE(off) === 0x02014b50) {
      const nameLen = cd.readUInt16LE(off + 28);
      const extraLen = cd.readUInt16LE(off + 30);
      const commentLen = cd.readUInt16LE(off + 32);
      names.push(cd.subarray(off + 46, off + 46 + nameLen).toString('utf8'));
      off += 46 + nameLen + extraLen + commentLen;
      if (names.length > 100000) return no('archive', 'Archives are not accepted.');
    }
    return zipNamesVerdict(names.filter((n) => n !== ''));
  } finally {
    await fh.close();
  }
}
