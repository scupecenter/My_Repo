/**
 * W5 (contract 0.15.70): the renderer of the Library forms. The same template language as the CW forms of design/forms (render.js, the "mini"
 * renderer): `{{path}}` (HTML-escaped), `{{{path}}}`, `{{#each list}}..{{else}}..{{/each}}`, `{{#if path}}..{{else}}..{{/if}}`, `{{this}}` and
 * dotted paths. There are no helpers and nothing is evaluated.
 *
 * Site data is always escaped: a raw `{{{x}}}` is raw only for the values the server builds itself (the CSS-safe copies the CW forms use in their
 * page margins); any other raw path is escaped as well, so a value typed into a site field can never become markup.
 */
const RAW_OK = new Set(['doc.qr_svg_uri', 'doc.ref_no_css', 'template.code_css', 'template.version_css']);

const esc = (s: unknown): string => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

type Ctx = Record<string, unknown>;

export function getPath(c: unknown, p: string): unknown {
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
 * L-4: the template is read by indexOf scans, never by a lazy regex over the whole text: an unclosed `{{` used to make every start position scan to the end
 * of the line (quadratic on a 3 MB template). `occurrence` remembers its last answer, so a failed or far search is not repeated for the next start position.
 */
function occurrence(src: string, token: string): (from: number) => number {
  let lastFrom = -1;
  let lastRes = -2;
  return (from) => {
    if (lastRes !== -2 && from >= lastFrom && (lastRes === -1 || lastRes >= from)) return lastRes;
    lastFrom = from;
    lastRes = src.indexOf(token, from);
    return lastRes;
  };
}
function nextMatch(src: string, re: RegExp): (from: number) => number {
  let lastFrom = -1;
  let lastRes = -2;
  return (from) => {
    if (lastRes !== -2 && from >= lastFrom && (lastRes === -1 || lastRes >= from)) return lastRes;
    lastFrom = from;
    re.lastIndex = from;
    const m = re.exec(src);
    lastRes = m ? m.index : -1;
    return lastRes;
  };
}

export const MAX_BLOCK_DEPTH = 32;

/** The next `{{#each x}}`, `{{#if x}}`, `{{/each}}`, `{{/if}}` (and `{{else...}}` when asked) at or after `from`; the same reading as the old pattern `\{\{(#(?:each|if)\b|\/(?:each|if)[|else])[^}]*\}\}`. */
function tagScanner(src: string, withElse: boolean): (from: number) => { index: number; end: number; tag: string } | null {
  const kw = withElse ? /(#(?:each|if)\b|\/(?:each|if)|else)/y : /(#(?:each|if)\b|\/(?:each|if))/y;
  const brace = occurrence(src, '}');
  const open = occurrence(src, '{{');
  return (from) => {
    let q = from;
    for (;;) {
      q = open(q);
      if (q < 0) return null;
      kw.lastIndex = q + 2;
      const m = kw.exec(src);
      if (m) {
        const c = brace(q + 2 + m[0].length);
        if (c >= 0 && src[c + 1] === '}') return { index: q, end: c + 2, tag: m[1] as string };
      }
      q += 1;
    }
  };
}

export function renderForm(tpl: string, data: Ctx): RenderResult {
  const missing = new Set<string>();
  const block = (src: string, ctx: unknown, depth: number): string => {
    let out = '';
    let i = 0;
    let p = 0;
    const open = occurrence(src, '{{');
    const raw3 = occurrence(src, '}}}');
    const raw2 = occurrence(src, '}}');
    const term = nextMatch(src, /[\n\r\u2028\u2029]/g);
    const lineOk = (a: number, b: number): boolean => {
      const t = term(a);
      return t < 0 || t >= b;
    };
    const blockTags = tagScanner(src, false);
    const elseTags = (inner: string): ((from: number) => { index: number; end: number; tag: string } | null) => tagScanner(inner, true);
    const OPEN_BLOCK = /\{\{#(each|if) /y;
    for (;;) {
      p = open(p);
      if (p < 0) break;
      // which of the three forms starts at p (the first that reads, as the old alternation did); X must be one or more characters of one line
      let kind = 0;
      let x0 = 0;
      let xEnd = 0;
      let end = 0;
      let bk = '';
      if (src.startsWith('{{{', p)) {
        const c = raw3(p + 4);
        if (c >= 0 && lineOk(p + 3, c)) { kind = 1; x0 = p + 3; xEnd = c; end = c + 3; }
      }
      if (!kind) {
        OPEN_BLOCK.lastIndex = p;
        const mo = OPEN_BLOCK.exec(src);
        if (mo) {
          const from = p + mo[0].length;
          const c = raw2(from + 1);
          if (c >= 0 && lineOk(from, c)) { kind = 2; x0 = from; xEnd = c; end = c + 2; bk = mo[1] as string; }
        }
      }
      if (!kind) {
        const c = raw2(p + 3);
        if (c >= 0 && lineOk(p + 2, c)) { kind = 3; x0 = p + 2; xEnd = c; end = c + 2; }
      }
      if (!kind) { p += 1; continue; }
      out += src.slice(i, p);
      i = end;
      p = end;
      const x = src.slice(x0, xEnd);
      if (kind === 1) {
        const path = x.trim();
        const v = getPath(ctx, path);
        if (v === undefined || v === null || v === '') missing.add(path);
        out += RAW_OK.has(path) ? String(v ?? '') : esc(v ?? '');
      } else if (kind === 2) {
        // the matching close, honouring nesting
        let d = 1;
        let j = src.length;
        let closeEnd = src.length;
        let from = i;
        for (;;) {
          const e = blockTags(from);
          if (!e) break;
          d += e.tag[0] === '#' ? 1 : -1;
          from = e.end;
          if (!d) { j = e.index; closeEnd = e.end; break; }
        }
        const inner = src.slice(i, j);
        i = closeEnd;
        p = i;
        let a = inner;
        let b = '';
        let dd = 0;
        const es = elseTags(inner);
        let pos = 0;
        for (;;) {
          const t = es(pos);
          if (!t) break;
          pos = t.end;
          if (t.tag[0] === '#') dd++;
          else if (t.tag[0] === '/') dd--;
          else if (!dd) {
            a = inner.slice(0, t.index);
            b = inner.slice(t.end);
            break;
          }
        }
        const v = getPath(ctx, x.trim());
        if (depth >= MAX_BLOCK_DEPTH) {
          missing.add(`(nesting deeper than ${MAX_BLOCK_DEPTH})`);
        } else if (bk === 'if') out += block(truthy(v) ? a : b, ctx, depth + 1);
        else
          out += Array.isArray(v) && v.length
            ? v.map((it) => block(a, it !== null && typeof it === 'object' ? { ...(ctx as Ctx), ...(it as Ctx) } : it, depth + 1)).join('')
            : block(b, ctx, depth + 1);
      } else {
        const path = x.trim();
        if (path === 'else' || path.startsWith('/')) continue; // a stray close tag is dropped
        const v = getPath(ctx, path);
        if (v === undefined || v === null || v === '') missing.add(path);
        out += esc(v ?? '');
      }
    }
    return out + src.slice(i);
  };
  return { html: block(tpl, data, 0), missing: [...missing].sort() };
}

/** The data of a form plus its bindings (`fields.<name>` = the value at the bound path) and the CSS-safe copies the CW templates use in their page margins. */
export function formData(data: Ctx, bindings: Record<string, string> | null | undefined): Ctx {
  const d = JSON.parse(JSON.stringify(data)) as Ctx;
  const fields: Record<string, unknown> = {};
  for (const [k, path] of Object.entries(bindings ?? {})) fields[k] = getPath(d, path) ?? '';
  d.fields = fields;
  const cssEsc = (v: unknown) => String(v ?? '').replace(/[\\"<>&\n\r']/g, '');
  const doc = (d.doc ?? {}) as Ctx;
  const tplInfo = (d.template ?? {}) as Ctx;
  d.doc = { ...doc, ref_no_css: cssEsc(doc.ref_no), qr_svg_uri: '' };
  d.template = { ...tplInfo, code_css: cssEsc(tplInfo.code), version_css: String(Number.parseInt(String(tplInfo.version ?? '0'), 10) || 0) };
  return d;
}

/** The headers of a served form: no script, no network, no framing by others; the browser shows it as a document. */
export const FORM_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
