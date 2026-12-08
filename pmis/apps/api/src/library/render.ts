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

/* L-4: the tags are found with plain indexOf scans, not one lazy-alternation regex
 * (/\{\{\{(.+?)\}\}\}|\{\{#(each|if) (.+?)\}\}|\{\{(.+?)\}\}/g): a template full of unmatched `{{` made
 * that regex rescan the whole tail from nearly every position (quadratic time). The scans below keep the
 * exact same grammar, including its quirks: a tag's text never spans a line break (the regex `.` did not),
 * `{{{x}}` is read as the escaped placeholder `{x`, `{{}}` is not a tag, and a failed position advances by
 * one character, the way the regex engine did. */

/** A line terminator ends a tag's text (the old regex used `.`, which never matches one). */
const LINE_BREAK = (c: number): boolean => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;

/** The index of `needle` at or after `min` (the content of a tag is at least one character, so the search
 * starts one past `from`), or -1 when a line break (or the end of the string) comes first. A line break
 * between `from` and the needle ends the tag's text (the old regex used `.`, which never matches one). */
function closeBeforeLineBreak(src: string, needle: string, from: number, min: number): number {
  // The first line break at or after `from` ends the tag's text, so the close tag must sit before it.
  // Bound the search by it: scanning for a far-away needle when the tag already failed at the line
  // break was quadratic on input like ('{{\n' x N) + '}}' (#3588 note).
  let bound = src.length;
  for (let k = from; k < src.length; k++) {
    if (LINE_BREAK(src.charCodeAt(k))) {
      bound = k;
      break;
    }
  }
  if (min >= bound) return -1;
  if (bound - min <= 256) {
    // A short window (the tag already ends at a line break): a manual scan never looks past it.
    for (let k = min; k + needle.length <= bound; k++) if (src.startsWith(needle, k)) return k;
    return -1;
  }
  const c = nextNeedle(src, needle, min);
  return c >= 0 && c < bound ? c : -1;
}

/* The far-needle search is remembered per (src, needle): the callers move forward through `src`, so the next `needle` at or
 * after a position that is not past the last answer is the same answer. Without this, a 3 MB template of long lines that each
 * open a tag, with the only close far away, searched to that close from every line (super-linear). */
let nnSrc = '';
const nnMemo = new Map<string, { start: number; at: number }>();
function nextNeedle(src: string, needle: string, min: number): number {
  if (nnSrc !== src) {
    nnSrc = src;
    nnMemo.clear();
  }
  const m = nnMemo.get(needle);
  if (m && m.start <= min && (m.at === -1 || m.at >= min)) return m.at;
  const at = src.indexOf(needle, min);
  nnMemo.set(needle, { start: min, at });
  return at;
}

/** One block tag at `at` (which holds `{{`): an opener `{{#each…` / `{{#if…` (a word boundary after the word)
 * or a closer `{{/each` / `{{/if` (no boundary, as before), then anything but `}` up to `}}`. With `withElse`,
 * `{{else…}}` counts too (the else of one nesting level). Null when the text at `at` is not such a tag. */
function blockTagAt(src: string, at: number, withElse: boolean): { kind: string; end: number } | null {
  let kind: string;
  if (src.startsWith('#each', at + 2)) kind = '#each';
  else if (src.startsWith('#if', at + 2)) kind = '#if';
  else if (src.startsWith('/each', at + 2)) kind = '/each';
  else if (src.startsWith('/if', at + 2)) kind = '/if';
  else if (withElse && src.startsWith('else', at + 2)) kind = 'else';
  else return null;
  const after = at + 2 + kind.length;
  if (kind[0] === '#' && after < src.length && /\w/.test(src.charAt(after))) return null; // the boundary the old regex required
  const brace = src.indexOf('}', after);
  if (brace < 0 || src.charAt(brace + 1) !== '}') return null; // [^}]* up to `}}`
  return { kind, end: brace + 2 };
}

/** The next block tag at or after `from`; a failed position advances by one character, as the regex did. */
function nextBlockTag(src: string, from: number, withElse: boolean): { kind: string; index: number; end: number } | null {
  let pos = from;
  for (;;) {
    const at = src.indexOf('{{', pos);
    if (at < 0) return null;
    const t = blockTagAt(src, at, withElse);
    if (t) return { kind: t.kind, index: at, end: t.end };
    pos = at + 1;
  }
}

export function renderForm(tpl: string, data: Ctx): RenderResult {
  const missing = new Set<string>();
  const block = (src: string, ctx: unknown): string => {
    let out = '';
    let i = 0; // the text up to here is copied
    let pos = 0; // the next start to try
    let closeAhead = -1; // a `}}` known to sit at/after the scan position; re-searched only once the scan passes it
    for (;;) {
      const at = src.indexOf('{{', pos);
      if (at < 0) break;
      // `{{{path}}}` (raw for the server-built paths): the first `}}}` after at least one char of path.
      if (src.startsWith('{{{', at)) {
        const close = closeBeforeLineBreak(src, '}}}', at + 3, at + 4);
        if (close > at + 3) {
          const p = src.slice(at + 3, close).trim();
          out += src.slice(i, at);
          i = close + 3;
          pos = i;
          const v = getPath(ctx, p);
          if (v === undefined || v === null || v === '') missing.add(p);
          out += RAW_OK.has(p) ? String(v ?? '') : esc(v ?? '');
          continue;
        }
      }
      // `{{#each list}}` / `{{#if path}}`: one space after the word, the path up to the first `}}`.
      const kind = src.startsWith('{{#each ', at) ? 'each' : src.startsWith('{{#if ', at) ? 'if' : null;
      if (kind !== null) {
        const pathAt = at + (kind === 'each' ? 8 : 6);
        const close = closeBeforeLineBreak(src, '}}', pathAt, pathAt + 1);
        if (close > pathAt) {
          out += src.slice(i, at);
          i = close + 2;
          // the matching close, honouring nesting
          let depth = 1;
          let j = src.length;
          let end = src.length;
          let scan = i;
          for (;;) {
            const e = nextBlockTag(src, scan, false);
            if (!e) break;
            depth += e.kind[0] === '#' ? 1 : -1;
            if (!depth) {
              j = e.index;
              end = e.end;
              break;
            }
            scan = e.end;
          }
          const inner = src.slice(i, j);
          i = end;
          let a = inner;
          let b = '';
          let d = 0;
          let split = 0;
          for (;;) {
            const x = nextBlockTag(inner, split, true);
            if (!x) break;
            if (x.kind[0] === '#') d++;
            else if (x.kind[0] === '/') d--;
            else if (!d) {
              a = inner.slice(0, x.index);
              b = inner.slice(x.end);
              break;
            }
            split = x.end;
          }
          const v = getPath(ctx, src.slice(pathAt, close).trim());
          if (kind === 'if') out += block(truthy(v) ? a : b, ctx);
          else
            out += Array.isArray(v) && v.length
              ? v.map((it) => block(a, it !== null && typeof it === 'object' ? { ...(ctx as Ctx), ...(it as Ctx) } : it)).join('')
              : block(b, ctx);
          pos = i;
          continue;
        }
      }
      // `{{path}}` (escaped): the first `}}` after at least one char of path.
      // The known-ahead position is reused while the scan has not passed it, so a far-away `}}`
      // is not searched for from every `{{` (quadratic on ('{{\n' x N) + '}}', the #3588 note).
      if (closeAhead < at + 2) closeAhead = src.indexOf('}}', at + 2);
      if (closeAhead < 0) break; // no `}}` ahead anywhere: no tag can start anywhere later either
      const close = closeBeforeLineBreak(src, '}}', at + 2, at + 3);
      if (close > at + 2) {
        const p = src.slice(at + 2, close).trim();
        out += src.slice(i, at);
        i = close + 2;
        pos = i;
        if (p === 'else' || p.startsWith('/')) continue; // a stray close tag is dropped
        const v = getPath(ctx, p);
        if (v === undefined || v === null || v === '') missing.add(p);
        out += esc(v ?? '');
        continue;
      }
      pos = at + 1; // no tag starts here (empty `{{}}` or a line break inside): try the next position
    }
    return out + src.slice(i);
  };
  return { html: block(tpl, data), missing: [...missing].sort() };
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
