import { sniff } from './sniff';

/**
 * One guard for the small public/admin image and template surfaces (file protection items 1-2, 2026-12-16):
 * the login-page background uses exactly the logo guard (magic bytes decide the type, a scripted SVG is
 * refused), a form signature must really be the PNG its data URL claims, and an HTML form template must
 * really be HTML in one consistent encoding before the sanitiser ever sees it. The client-sent MIME type
 * and file name are never trusted on their own.
 */

export type GuardResult<T> = { ok: true; value: T } | { ok: false; message: string };

const IDENTITY_IMAGE_EXTS = ['png', 'jpg', 'svg', 'webp'];

/** The logo guard, shared: PNG/JPEG/SVG/WebP decided from the bytes; returns the canonical MIME to store. */
export function guardIdentityImage(buffer: Buffer, maxBytes: number, label: string): GuardResult<{ mime: string; ext: string }> {
  if (!buffer?.length) return { ok: false, message: 'Choose an image file.' };
  if (buffer.length > maxBytes) return { ok: false, message: `The ${label} image is too large.` };
  const s = sniff(buffer);
  if (!s.ok || !IDENTITY_IMAGE_EXTS.includes(s.ext)) {
    return { ok: false, message: 'Choose a PNG, JPEG, SVG or WebP image.' };
  }
  return { ok: true, value: { mime: s.mime, ext: s.ext } };
}

/**
 * A drawn form signature: `data:image/png;base64,...` whose decoded bytes are really a PNG (magic bytes),
 * canonically base64-encoded (no smuggled whitespace or missing padding a lenient decoder would accept),
 * and within the size the surface allows.
 */
export function guardPngSignature(dataUrl: string, maxBytes = 225_000): GuardResult<{ bytes: Buffer }> {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!m || !m[1]) return { ok: false, message: 'The signature must be a PNG image.' };
  const b64 = m[1];
  if (b64.length % 4 !== 0) return { ok: false, message: 'The signature must be a PNG image.' };
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length === 0 || bytes.length > maxBytes || bytes.toString('base64') !== b64) {
    return { ok: false, message: 'The signature must be a PNG image.' };
  }
  const s = sniff(bytes);
  if (!s.ok || s.ext !== 'png') return { ok: false, message: 'The signature must be a PNG image.' };
  return { ok: true, value: { bytes } };
}

const CHARSET_ALIASES = new Set(['utf-8', 'utf8', 'unicode-1-1-utf-8']);

/** Every charset the markup declares (meta charset / http-equiv / XML declaration), lower-cased. */
export function declaredCharsets(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const direct = /\bcharset\s*=\s*["']?\s*([A-Za-z0-9._-]+)/i.exec(tag);
    if (direct?.[1]) out.push(direct[1].toLowerCase());
  }
  const xml = /^\s*<\?xml\b[^>]*\bencoding\s*=\s*["']\s*([A-Za-z0-9._-]+)/i.exec(html);
  if (xml?.[1]) out.push(xml[1].toLowerCase());
  return out;
}

/**
 * An HTML template as text (the JSON save path): it must look like HTML (a tag, not a binary or another
 * document type wearing an .html name) and every charset it declares must be UTF-8, the one encoding the
 * system stores and serves; a conflicting or foreign declaration is refused, never silently reinterpreted.
 */
export function guardHtmlText(html: string): GuardResult<{ html: string }> {
  if (!html || html.includes('\u0000')) return { ok: false, message: 'An HTML file (.html), UTF-8 text.' };
  const trimmed = (html.charCodeAt(0) === 0xfeff ? html.slice(1) : html).trimStart();
  // Markup first (a doctype, a comment or any tag — fragments included): plain text, JSON, a PDF or
  // another document type renamed .html is refused here; markup the allow-list forbids is refused by
  // checkTemplate next, with its own unsafe_html error, so this guard never masks that verdict.
  if (!/^<(?:!doctype\s+html\b|!--|\/?[a-z][a-z0-9-]*[\s>/])/i.test(trimmed)) {
    return { ok: false, message: 'An HTML file (.html), UTF-8 text.' };
  }
  const charsets = declaredCharsets(html);
  if (charsets.some((c) => !CHARSET_ALIASES.has(c))) {
    return { ok: false, message: 'The HTML template must declare UTF-8 encoding (or no encoding).' };
  }
  return { ok: true, value: { html } };
}

/**
 * An uploaded HTML template file: the name must say .html/.htm, the bytes must be valid UTF-8 (a strict
 * decode, so Latin-1/Windows-1256 bytes are refused instead of mojibake), no UTF-16/32 BOM, and the text
 * then passes the same type/charset guard as the JSON path.
 */
export function guardHtmlTemplateFile(buffer: Buffer, fileName: string): GuardResult<{ html: string }> {
  if (!/\.(html?|htm)$/i.test(fileName || '')) return { ok: false, message: 'An HTML file (.html), UTF-8 text.' };
  if (!buffer?.length || buffer.includes(0)) return { ok: false, message: 'An HTML file (.html), UTF-8 text.' };
  // UTF-16/UTF-32 byte-order marks: a different encoding than the UTF-8 the system stores.
  if ((buffer[0] === 0xff && buffer[1] === 0xfe) || (buffer[0] === 0xfe && buffer[1] === 0xff)) {
    return { ok: false, message: 'The HTML template must be UTF-8 encoded.' };
  }
  let html: string;
  try {
    html = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return { ok: false, message: 'The HTML template must be UTF-8 encoded.' };
  }
  return guardHtmlText(html);
}
