/**
 * W5 (contract 0.15.70): the renderer of the Library forms. The same template language as the CW forms of design/forms (render.js, the "mini"
 * renderer): `{{path}}` (HTML-escaped), `{{{path}}}`, `{{#each list}}..{{else}}..{{/each}}`, `{{#if path}}..{{else}}..{{/if}}`, `{{this}}` and
 * dotted paths. There are no helpers and nothing is evaluated.
 *
 * Site data is always escaped: a raw `{{{x}}}` is raw only for the values the server builds itself (the CSS-safe copies the CW forms use in their
 * page margins); any other raw path is escaped as well, so a value typed into a site field can never become markup.
 */
import QRCode from 'qrcode';

const RAW_OK = new Set(['doc.qr_svg_uri', 'doc.ref_no_css', 'template.code_css', 'template.version_css']);

const esc = (s: unknown): string => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

type Ctx = Record<string, unknown>;

function getPath(c: unknown, p: string): unknown {
  if (p === 'this') return c;
  return p.split('.').reduce<unknown>((o, k) => (o === null || o === undefined || typeof o !== 'object' ? undefined : (o as Record<string, unknown>)[k]), c);
}
const truthy = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : !!v);

export interface RenderResult {
  html: string;
  /** placeholders that had no value (shown to the user as a warning; never an error) */
  missing: string[];
}

/**
 * L-4: the tag scanners below walk the template with indexOf and remember the last answer, so a template full of unclosed `{{` costs time in
 * proportion to its size. They replace three regular expressions (`(.+?)` and `[^}]*` tried again from every unclosed `{{`, which grew with the
 * square of the size); the matches are the same ones those expressions gave.
 */
function finder(find: (from: number) => number): (from: number) => number {
  let from = -1;
  let last = -2;
  return (pos) => {
    if (last !== -2 && from <= pos && (last === -1 || last >= pos)) return last;
    from = pos;
    last = find(pos);
    return last;
  };
}
const isTerm = (c: number): boolean => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;

interface Tag { index: number; end: number; g1?: string; g2?: string; g3?: string; g4?: string }

/** The next `{{{x}}}`, `{{#each x}}` / `{{#if x}}` or `{{x}}` at or after `from` (a `.` never crosses a line break). */
function makeTagScanner(src: string): (from: number) => Tag | null {
  const term = finder((pos) => { for (let i = pos; i < src.length; i++) if (isTerm(src.charCodeAt(i))) return i; return -1; });
  const close3 = finder((pos) => src.indexOf('}}}', pos));
  const close2a = finder((pos) => src.indexOf('}}', pos));
  const close2b = finder((pos) => src.indexOf('}}', pos));
  return (from) => {
    let s = src.indexOf('{{', from);
    while (s >= 0) {
      const t0 = term(s);
      const lineEnd = t0 < 0 ? src.length : t0;
      if (src[s + 2] === '{') {
        const k = close3(s + 4);
        if (k >= 0 && k <= lineEnd) return { index: s, end: k + 3, g1: src.slice(s + 3, k) };
      }
      const kind = src.startsWith('{{#each ', s) ? 'each' : src.startsWith('{{#if ', s) ? 'if' : '';
      if (kind) {
        const cs = s + (kind === 'each' ? 8 : 6);
        const k = close2a(cs + 1);
        if (k >= 0 && k <= lineEnd) return { index: s, end: k + 2, g2: kind, g3: src.slice(cs, k) };
      }
      const k = close2b(s + 3);
      if (k >= 0 && k <= lineEnd) return { index: s, end: k + 2, g4: src.slice(s + 2, k) };
      s = src.indexOf('{{', s + 1);
    }
    return null;
  };
}

/** The next block tag (`{{#each`, `{{#if`, `{{/each`, `{{/if`, and `{{else` when asked) up to its `}}`, at or after `from`. */
function makeBlockScanner(src: string, withElse: boolean): (from: number) => { index: number; end: number; tag: string } | null {
  const brace = finder((pos) => src.indexOf('}', pos));
  const word = /\w/;
  return (from) => {
    let s = src.indexOf('{{', from);
    while (s >= 0) {
      const a = s + 2;
      let tag = '';
      if (src[a] === '#') {
        if (src.startsWith('each', a + 1) && !word.test(src[a + 5] ?? '')) tag = '#each';
        else if (src.startsWith('if', a + 1) && !word.test(src[a + 3] ?? '')) tag = '#if';
      } else if (src[a] === '/') {
        if (src.startsWith('each', a + 1)) tag = '/each';
        else if (src.startsWith('if', a + 1)) tag = '/if';
      } else if (withElse && src.startsWith('else', a)) tag = 'else';
      if (tag) {
        const b = brace(a + tag.length);
        if (b >= 0 && src[b + 1] === '}') return { index: s, end: b + 2, tag };
      }
      s = src.indexOf('{{', s + 1);
    }
    return null;
  };
}

const MAX_BLOCK_DEPTH = 32;

export function renderForm(tpl: string, data: Ctx): RenderResult {
  const missing = new Set<string>();
  const block = (src: string, ctx: unknown, depth: number): string => {
    let out = '';
    let i = 0;
    const nextTag = makeTagScanner(src);
    let m: Tag | null;
    while ((m = nextTag(i))) {
      out += src.slice(i, m.index);
      i = m.end;
      if (m.g1 !== undefined) {
        const p = m.g1.trim();
        const v = getPath(ctx, p);
        if (v === undefined || v === null || v === '') missing.add(p);
        out += RAW_OK.has(p) ? String(v ?? '') : esc(v ?? '');
      } else if (m.g2 !== undefined) {
        // the matching close, honouring nesting
        let nest = 1;
        let j = src.length;
        let end = src.length;
        const nextBlock = makeBlockScanner(src, false);
        let e = nextBlock(i);
        while (e) {
          nest += e.tag[0] === '#' ? 1 : -1;
          if (!nest) {
            j = e.index;
            end = e.end;
            break;
          }
          e = nextBlock(e.end);
        }
        const inner = src.slice(i, j);
        i = end;
        let a = inner;
        let b = '';
        let d = 0;
        const nextInner = makeBlockScanner(inner, true);
        let x = nextInner(0);
        while (x) {
          const tag = x.tag;
          if (tag[0] === '#') d++;
          else if (tag[0] === '/') d--;
          else if (!d) {
            a = inner.slice(0, x.index);
            b = inner.slice(x.end);
            break;
          }
          x = nextInner(x.end);
        }
        const v = getPath(ctx, (m.g3 as string).trim());
        if (depth >= MAX_BLOCK_DEPTH) missing.add(`(nesting deeper than ${MAX_BLOCK_DEPTH})`);
        else if (m.g2 === 'if') out += block(truthy(v) ? a : b, ctx, depth + 1);
        else
          out += Array.isArray(v) && v.length
            ? v.map((it) => block(a, it !== null && typeof it === 'object' ? { ...(ctx as Ctx), ...(it as Ctx) } : it, depth + 1)).join('')
            : block(b, ctx, depth + 1);
      } else {
        const p = (m.g4 as string).trim();
        if (p === 'else' || p.startsWith('/')) continue; // a stray close tag is dropped
        const v = getPath(ctx, p);
        if (v === undefined || v === null || v === '') missing.add(p);
        out += esc(v ?? '');
      }
    }
    return out + src.slice(i);
  };
  return { html: block(tpl, data, 0), missing: [...missing].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)) };
}

/**
 * The QR code of a generated form (D8 2d): a black and white SVG as a data URI, the only image source the form's CSP allows. Empty when there is nothing to
 * encode, so a preview (no number taken) and a text too long for a code keep the margin blank as before. Pure: the text is the caller's.
 */
export function qrSvgUri(text: string | null | undefined): string {
  const t = (text ?? '').trim();
  if (!t || t.length > 500) return '';
  let qr: ReturnType<typeof QRCode.create>;
  try {
    qr = QRCode.create(t, { errorCorrectionLevel: 'M' });
  } catch {
    return '';
  }
  const n = qr.modules.size;
  const q = 2;
  let path = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.modules.get(x, y)) path += `M${x + q} ${y + q}h1v1h-1z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * q} ${n + 2 * q}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

/** The text a generated form's QR code holds: the link to the form in the Library archive when the base address is set, else the form number. */
export function qrTextFor(refNo: unknown, appBaseUrl: string | undefined): string {
  const ref = String(refNo ?? '').trim();
  if (!ref) return '';
  return appBaseUrl ? `${appBaseUrl.replace(/\/+$/, '')}/library/archive?q=${encodeURIComponent(ref)}` : ref;
}

/** The data of a form plus its bindings (`fields.<name>` = the value at the bound path) and the CSS-safe copies the CW templates use in their page margins. */
export function formData(data: Ctx, bindings: Record<string, string> | null | undefined, qrText?: string | null): Ctx {
  const d = JSON.parse(JSON.stringify(data)) as Ctx;
  const fields: Record<string, unknown> = {};
  for (const [k, path] of Object.entries(bindings ?? {})) fields[k] = getPath(d, path) ?? '';
  d.fields = fields;
  const cssEsc = (v: unknown) => String(v ?? '').replace(/[\\"<>&\n\r']/g, '');
  const doc = (d.doc ?? {}) as Ctx;
  const tplInfo = (d.template ?? {}) as Ctx;
  d.doc = { ...doc, ref_no_css: cssEsc(doc.ref_no), qr_svg_uri: qrSvgUri(qrText) };
  d.template = { ...tplInfo, code_css: cssEsc(tplInfo.code), version_css: String(Number.parseInt(String(tplInfo.version ?? '0'), 10) || 0) };
  return d;
}

/** The headers of a served form: no script, no network, no framing by others; the browser shows it as a document. */
export const FORM_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
