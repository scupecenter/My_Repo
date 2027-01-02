/**
 * Engine unification G (migration 10900, contract 0.15.10900): one template/form engine.
 *
 * One registry, one placeholder grammar, one renderer, one sanitizer and one field-definition model serve the
 * template library, field forms, public intake, personal record templates, custom fields, register columns and
 * mail templates. Each consumer keeps its own storage, rights and audit; it maps its stored shape to FieldDef /
 * TemplateDef through the adapters below and renders/validates through here, so a placeholder, a field type or a
 * sanitizer rule exists exactly once. Pure functions only: no database, no rights decision, no delivery.
 */

export type TemplateKindKey = 'library' | 'field_form' | 'intake' | 'record_template' | 'custom_field' | 'register' | 'mail';

export interface TemplateKind {
  key: TemplateKindKey;
  label_en: string;
  label_ar: string;
  /** The module whose door enforces rights for this kind. */
  module: string;
  /** `migrated` renders/validates through this engine today; `remaining` is listed in the spec with its exact file. */
  status: 'migrated' | 'remaining';
  /** Placeholders this kind may use; `*` means the record's own fields. */
  placeholders: readonly string[];
}

export const TEMPLATE_KINDS: readonly TemplateKind[] = [
  { key: 'library', label_en: 'Template library', label_ar: 'مكتبة القوالب', module: 'templates', status: 'migrated', placeholders: ['*'] },
  { key: 'field_form', label_en: 'Field forms', label_ar: 'نماذج الميدان', module: 'field_forms', status: 'migrated', placeholders: ['site_code', 'site_name', 'form_code', 'submitted_at'] },
  { key: 'intake', label_en: 'Public intake forms', label_ar: 'نماذج الاستقبال العامة', module: 'intake', status: 'migrated', placeholders: ['form_code', 'submitted_at'] },
  { key: 'record_template', label_en: 'Record templates', label_ar: 'قوالب السجلات', module: 'record_templates', status: 'migrated', placeholders: ['*'] },
  { key: 'custom_field', label_en: 'Custom fields', label_ar: 'الحقول المخصصة', module: 'custom_fields', status: 'migrated', placeholders: ['*'] },
  { key: 'register', label_en: 'Register columns', label_ar: 'أعمدة السجلات', module: 'registers', status: 'migrated', placeholders: ['*'] },
  { key: 'mail', label_en: 'Mail templates', label_ar: 'قوالب البريد', module: 'mail', status: 'migrated', placeholders: ['app_url', 'subject', 'body', 'kind', 'recipient_name', 'site_code', 'site_name', 'record_code', 'due_date'] },
];

const TEMPLATE_KIND_MAP: ReadonlyMap<string, TemplateKind> = new Map(TEMPLATE_KINDS.map((k) => [k.key, k]));

/** The one field-definition model. Every form-like consumer maps its stored field to this shape. */
export type FieldType =
  | 'text' | 'longtext' | 'number' | 'yesno' | 'choice' | 'multi_choice' | 'date' | 'datetime'
  | 'email' | 'phone' | 'url' | 'money' | 'percent' | 'user' | 'site' | 'company' | 'file' | 'signature';

export interface FieldDef {
  key: string;
  label_en: string;
  label_ar: string;
  type: FieldType;
  required: boolean;
  options: readonly string[];
  max_length?: number;
  /** Hidden fields never render, export or print (the export column switches read the same flag). */
  hidden?: boolean;
  /** Personal fields are left empty in exports and prints for callers without the personal-data right. */
  personal?: boolean;
}

export interface TemplateDef {
  kind: TemplateKindKey;
  code: string;
  name_en: string;
  name_ar: string;
  enabled: boolean;
  fields: readonly FieldDef[];
  body_en?: string;
  body_ar?: string;
}

export interface FieldError { path: string; code: string; message: string }

const TEXT_MAX = 200;
const LONGTEXT_MAX = 4000;

/**
 * Validates answers against field definitions: unknown keys refused, required filled, value has the field's type.
 * Messages match the field-forms wording that shipped first, so migrating a consumer changes no answer it gives.
 */
export function validateAnswers(fields: readonly FieldDef[], answers: Record<string, unknown>, opts: { pathPrefix?: string } = {}): FieldError[] {
  const prefix = opts.pathPrefix ?? '/answers';
  const errs: FieldError[] = [];
  const keys = new Set(fields.map((f) => f.key));
  for (const k of Object.keys(answers)) if (!keys.has(k)) errs.push({ path: `${prefix}/${k}`, code: 'unknown_field', message: 'Not a field of this form.' });
  for (const f of fields) {
    const v = answers[f.key];
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
    if (empty) { if (f.required) errs.push({ path: `${prefix}/${f.key}`, code: 'required', message: 'Required.' }); continue; }
    const bad = (m: string) => errs.push({ path: `${prefix}/${f.key}`, code: 'invalid', message: m });
    switch (f.type) {
      case 'text': if (typeof v !== 'string' || v.length > (f.max_length ?? TEXT_MAX)) bad(`Text up to ${f.max_length ?? TEXT_MAX} characters.`); break;
      case 'longtext': if (typeof v !== 'string' || v.length > (f.max_length ?? LONGTEXT_MAX)) bad(`Text up to ${f.max_length ?? LONGTEXT_MAX} characters.`); break;
      case 'number': case 'money': case 'percent':
        if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e12) bad('A number.');
        else if (f.type === 'percent' && (v < 0 || v > 100)) bad('A percent from 0 to 100.');
        break;
      case 'yesno': if (typeof v !== 'boolean') bad('Yes or no.'); break;
      case 'choice': if (typeof v !== 'string' || !f.options.includes(v)) bad('One of the listed options.'); break;
      case 'multi_choice':
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !f.options.includes(x))) bad('Listed options only.');
        break;
      case 'date': if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) bad('A date (YYYY-MM-DD).'); break;
      case 'datetime': if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) bad('A date and time.'); break;
      case 'email': if (typeof v !== 'string' || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(v)) bad('An email address.'); break;
      case 'phone': if (typeof v !== 'string' || !/^[+0-9][0-9 ()-]{5,24}$/.test(v)) bad('A phone number.'); break;
      case 'url': if (typeof v !== 'string' || !/^https?:\/\/[^\s]+$/i.test(v)) bad('A web address.'); break;
      case 'user': case 'site': case 'company':
        if (typeof v !== 'string' || v.trim() === '' || v.length > 120) bad('A chosen record.');
        break;
      case 'file': case 'signature':
        if (typeof v !== 'string' || v.length > 300000) bad('An uploaded file.');
        break;
    }
  }
  return errs;
}

/** Adapter: a field-form kind (migration 1496 shape) to the one model. */
export function fieldFormToTemplateDef(form: {
  code: string; name_en: string; name_ar: string; enabled: boolean;
  fields: readonly { key: string; label_en: string; label_ar: string; type: FieldType; required: boolean; options: readonly string[] }[];
}): TemplateDef {
  return { kind: 'field_form', code: form.code, name_en: form.name_en, name_ar: form.name_ar, enabled: form.enabled, fields: form.fields.map((f) => ({ ...f, options: [...f.options] })) };
}

/** Adapter: a custom-field / register-column row (code, labels, type word, flags) to the one model. Unknown type words read as text, never crash a render. */
export function columnToFieldDef(col: {
  code?: string; key?: string; label_en?: string; title_en?: string; label_ar?: string; title_ar?: string;
  type?: string; data_type?: string; required?: boolean; is_required?: boolean;
  options?: readonly string[]; hidden?: boolean; is_hidden?: boolean; personal?: boolean; is_personal?: boolean;
}): FieldDef {
  const typeWord = (col.type ?? col.data_type ?? 'text').toLowerCase();
  const type: FieldType = (['text', 'longtext', 'number', 'yesno', 'choice', 'multi_choice', 'date', 'datetime', 'email', 'phone', 'url', 'money', 'percent', 'user', 'site', 'company', 'file', 'signature'] as string[]).includes(typeWord)
    ? (typeWord as FieldType)
    : typeWord === 'boolean' ? 'yesno' : typeWord === 'select' ? 'choice' : typeWord === 'textarea' ? 'longtext' : 'text';
  return {
    key: col.code ?? col.key ?? '',
    label_en: col.label_en ?? col.title_en ?? col.code ?? col.key ?? '',
    label_ar: col.label_ar ?? col.title_ar ?? '',
    type,
    required: col.required ?? col.is_required ?? false,
    options: col.options ?? [],
    hidden: col.hidden ?? col.is_hidden ?? false,
    personal: col.personal ?? col.is_personal ?? false,
  };
}

/**
 * The one placeholder grammar: `{{path}}`, `{{path|filter}}`, `{{path|filter:arg}}`, `{{path|default:text}}`.
 * Paths are dotted identifiers only — no expression language, no function calls, nothing a template author can
 * turn into code. Filters: upper, lower, trim, date (YYYY-MM-DD), number (grouped), default.
 */
export interface Placeholder { raw: string; path: string; filter?: string; arg?: string }

/**
 * Linear scan, never one global regex over author text: a body full of `{{{{A|_:|`
 * repetitions made the old placeholder regex backtrack (CodeQL js/redos, #3675).
 * Each `{{` looks for its `}}` inside a bounded window and the inner text must
 * match the anchored grammar exactly; anything else stays literal text.
 */
const PLACEHOLDER_INNER_RE = /^\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*(?:\|\s*([a-z_]+)(?::([^{}]*))?)?$/;
const PLACEHOLDER_MAX_INNER = 512;

interface PlaceholderSpan extends Placeholder { start: number; end: number }

function scanPlaceholders(body: string): PlaceholderSpan[] {
  const out: PlaceholderSpan[] = [];
  let i = 0;
  while (i < body.length) {
    const start = body.indexOf('{{', i);
    if (start < 0) break;
    const close = body.indexOf('}}', start + 2);
    if (close < 0) break;
    const inner = body.slice(start + 2, close);
    const m = inner.length <= PLACEHOLDER_MAX_INNER ? PLACEHOLDER_INNER_RE.exec(inner) : null;
    if (!m) { i = start + 2; continue; }
    out.push({ raw: body.slice(start, close + 2), path: m[1]!, filter: m[2], arg: m[3]?.trim(), start, end: close + 2 });
    i = close + 2;
  }
  return out;
}

export function placeholdersIn(body: string): Placeholder[] {
  return scanPlaceholders(body).map(({ raw, path, filter, arg }) => ({ raw, path, filter, arg }));
}

/** Refuses a body whose placeholders the kind does not allow (checked at save time by the owning door). */
export function placeholderErrors(kind: TemplateKindKey, body: string): FieldError[] {
  const def = TEMPLATE_KIND_MAP.get(kind);
  if (!def || def.placeholders.includes('*')) return [];
  const allowed = new Set(def.placeholders);
  return placeholdersIn(body)
    .filter((p) => !allowed.has(p.path.split('.')[0]!))
    .map((p) => ({ path: '/body', code: 'unknown_placeholder', message: `{{${p.path}}} is not available in this template. Allowed: ${def.placeholders.join(', ')}.` }));
}

const escapeHtml = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

function lookup(data: Record<string, unknown>, path: string): unknown {
  let cur: unknown = data;
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function applyFilter(value: unknown, filter?: string, arg?: string): string {
  if (value === undefined || value === null || value === '') return filter === 'default' ? (arg ?? '') : '';
  switch (filter) {
    case 'upper': return String(value).toUpperCase();
    case 'lower': return String(value).toLowerCase();
    case 'trim': return String(value).trim();
    case 'date': {
      const d = new Date(String(value));
      return Number.isNaN(d.getTime()) ? String(value) : d.toISOString().slice(0, 10);
    }
    case 'number': {
      const n = Number(value);
      return Number.isFinite(n) ? n.toLocaleString('en-US') : String(value);
    }
    case 'default': return String(value);
    default: return String(value);
  }
}

/**
 * The one renderer. `text` mode substitutes raw values (mail subject, plain text); `html` mode escapes every
 * substituted value and then sanitizes the whole body, so template data can never inject markup. Missing values
 * render empty unless the placeholder carries a default; `missing: 'keep'` leaves the placeholder for a later pass.
 */
export function renderTemplate(
  body: string,
  data: Record<string, unknown>,
  opts: { mode?: 'text' | 'html'; missing?: 'empty' | 'keep'; maxLength?: number } = {},
): string {
  const max = opts.maxLength ?? 100000;
  const source = body.slice(0, max);
  let rendered = '';
  let last = 0;
  for (const p of scanPlaceholders(source)) {
    rendered += source.slice(last, p.start);
    const value = lookup(data, p.path);
    if ((value === undefined || value === null) && p.filter !== 'default' && opts.missing === 'keep') {
      rendered += p.raw;
    } else {
      const text = applyFilter(value, p.filter, p.arg);
      rendered += opts.mode === 'html' ? escapeHtml(text) : text;
    }
    last = p.end;
  }
  rendered += source.slice(last);
  return opts.mode === 'html' ? sanitizeHtml(rendered) : rendered;
}

const ALLOWED_TAGS = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'h1', 'h2', 'h3', 'span', 'div', 'a', 'img']);
const ALLOWED_ATTRS: Record<string, ReadonlySet<string>> = {
  a: new Set(['href', 'title']),
  img: new Set(['src', 'alt', 'width', 'height']),
  td: new Set(['colspan', 'rowspan']),
  th: new Set(['colspan', 'rowspan']),
};

/**
 * The one sanitizer for template HTML (mail bodies, generated documents, print sheets): an allowlist of tags and
 * attributes, script/style/iframe/object/embed/form removed with their content, every on* handler and style
 * attribute dropped, href/src limited to http(s), mailto, tel and data:image. Anything not listed does not pass.
 */
export function sanitizeHtml(html: string): string {
  // Repeat the block removal until stable so a nested spelling (<scr<script>ipt>) cannot reassemble a tag.
  let withoutBlocks = html;
  for (let i = 0; i < 5; i++) {
    const next = withoutBlocks.replace(/<(script|style|iframe|object|embed|form|link|meta|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<(script|style|iframe|object|embed|form|link|meta|title)\b[^>]*\/?>/gi, '');
    if (next === withoutBlocks) break;
    withoutBlocks = next;
  }
  return withoutBlocks.replace(/<\/?([A-Za-z][A-Za-z0-9]*)\b([^>]*)>/g, (raw, tagRaw: string, attrs: string) => {
    const tag = tagRaw.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (raw.startsWith('</')) return `</${tag}>`;
    const allowed = ALLOWED_ATTRS[tag];
    const kept: string[] = [];
    if (allowed) {
      let p = 0;
      while (p < attrs.length) {
        while (p < attrs.length && /[ \t/]/.test(attrs[p]!)) p++;
        const nameStart = p;
        while (p < attrs.length && /[A-Za-z0-9-]/.test(attrs[p]!)) p++;
        const rawName = attrs.slice(nameStart, p);
        while (p < attrs.length && /[ \t]/.test(attrs[p]!)) p++;
        if (!rawName || attrs[p] !== '=') { while (p < attrs.length && !/[ \t]/.test(attrs[p]!)) p++; continue; }
        p++;
        while (p < attrs.length && /[ \t]/.test(attrs[p]!)) p++;
        let value: string;
        const quote = attrs[p];
        if (quote === '"' || quote === "'") {
          const end = attrs.indexOf(quote, p + 1);
          value = end < 0 ? attrs.slice(p + 1) : attrs.slice(p + 1, end);
          p = end < 0 ? attrs.length : end + 1;
        } else {
          const valueStart = p;
          while (p < attrs.length && !/[\s>"']/.test(attrs[p]!)) p++;
          value = attrs.slice(valueStart, p);
        }
        const name = rawName.toLowerCase();
        if (!allowed.has(name)) continue;
        if ((name === 'href' || name === 'src') && !/^(https?:\/\/|mailto:|tel:|data:image\/(?:png|jpeg|gif|webp)[;,])/i.test(value.trim())) continue;
        kept.push(`${name}="${escapeHtml(value)}"`);
      }
    }
    return `<${tag}${kept.length ? ` ${kept.join(' ')}` : ''}>`;
  });
}
