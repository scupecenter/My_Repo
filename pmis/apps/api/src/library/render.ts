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

/** Hard bounds so a hostile or broken template cannot make rendering quadratic or unbounded (the upload cap is 3 MB). */
export const RENDER_LIMITS = { templateChars: 3_000_000, tags: 20_000, depth: 32, iterations: 100_000, outputChars: 12_000_000 } as const;

export class RenderLimitError extends Error {}

type Node =
  | { kind: 'text'; text: string }
  | { kind: 'value'; path: string; raw: boolean }
  | { kind: 'block'; op: 'each' | 'if'; path: string; then: Node[]; otherwise: Node[] };

export function renderForm(tpl: string, data: Ctx): RenderResult {
  if (tpl.length > RENDER_LIMITS.templateChars) throw new RenderLimitError('The form template is too large to render.');
  const missing = new Set<string>();

  // One linear pass into a tree. Tag bodies are bounded and may not contain braces, so an unclosed
  // "{{" followed by megabytes of text costs one bounded scan, never a rescan of the tail; nested
  // blocks are parsed once instead of being rescanned at every level.
  const root: Node[] = [];
  const stack: { op: 'each' | 'if'; path: string; then: Node[]; otherwise: Node[]; inElse: boolean }[] = [];
  const current = (): Node[] => {
    const top = stack[stack.length - 1];
    return top ? (top.inElse ? top.otherwise : top.then) : root;
  };
  // Tag bodies stay on one line and bounded (main's L-4 rule: a `.` never crosses a line break; the old expressions matched the same set).
  const re = /\{\{\{([^{}\n\r\u2028\u2029]{1,512}?)\}\}\}|\{\{#(each|if) ([^{}\n\r\u2028\u2029]{1,512}?)\}\}|\{\{([^{}\n\r\u2028\u2029]{1,512}?)\}\}/g;
  let i = 0;
  let tags = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tpl))) {
    if (++tags > RENDER_LIMITS.tags) throw new RenderLimitError('The form template has too many placeholders to render.');
    if (m.index > i) current().push({ kind: 'text', text: tpl.slice(i, m.index) });
    i = re.lastIndex;
    if (m[1] !== undefined) {
      current().push({ kind: 'value', path: m[1].trim(), raw: true });
    } else if (m[2] !== undefined) {
      if (stack.length >= RENDER_LIMITS.depth) throw new RenderLimitError('The form template is nested too deeply to render.');
      stack.push({ op: m[2] as 'each' | 'if', path: (m[3] as string).trim(), then: [], otherwise: [], inElse: false });
    } else {
      const p = (m[4] as string).trim();
      if (p === 'else') {
        const top = stack[stack.length - 1];
        if (top && !top.inElse) top.inElse = true; // a stray else is dropped, as before
      } else if (p === '/each' || p === '/if') {
        const top = stack.pop();
        if (top) current().push({ kind: 'block', op: top.op, path: top.path, then: top.then, otherwise: top.otherwise });
        // a stray close tag is dropped, as before
      } else if (p.startsWith('/')) {
        // a stray close tag is dropped, as before
      } else {
        current().push({ kind: 'value', path: p, raw: false });
      }
    }
  }
  if (i < tpl.length) current().push({ kind: 'text', text: tpl.slice(i) });
  // Unclosed blocks run to the end of the template, as before.
  while (stack.length) {
    const top = stack.pop() as { op: 'each' | 'if'; path: string; then: Node[]; otherwise: Node[] };
    current().push({ kind: 'block', op: top.op, path: top.path, then: top.then, otherwise: top.otherwise });
  }

  let out = '';
  let iterations = 0;
  const emit = (text: string): void => {
    out += text;
    if (out.length > RENDER_LIMITS.outputChars) throw new RenderLimitError('The filled form is too large to render.');
  };
  const render = (nodes: Node[], ctx: unknown): void => {
    for (const node of nodes) {
      if (node.kind === 'text') {
        emit(node.text);
      } else if (node.kind === 'value') {
        const v = getPath(ctx, node.path);
        if (v === undefined || v === null || v === '') missing.add(node.path);
        emit(node.raw && RAW_OK.has(node.path) ? String(v ?? '') : esc(v ?? ''));
      } else {
        const v = getPath(ctx, node.path);
        if (node.op === 'if') {
          render(truthy(v) ? node.then : node.otherwise, ctx);
        } else if (Array.isArray(v) && v.length) {
          for (const it of v) {
            if (++iterations > RENDER_LIMITS.iterations) throw new RenderLimitError('The filled form has too many repeated rows to render.');
            render(node.then, it !== null && typeof it === 'object' ? { ...(ctx as Ctx), ...(it as Ctx) } : it);
          }
        } else {
          render(node.otherwise, ctx);
        }
      }
    }
  };
  render(root, data);
  return { html: out, missing: [...missing].sort() };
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
