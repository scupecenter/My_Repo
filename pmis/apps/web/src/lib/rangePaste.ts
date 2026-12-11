/**
 * G3-1 — pasted text to a field value, by field type (must-have م-11).
 * The conversion is the same for paste and for fill-down: fill copies the
 * display text of the top cell, which is parsed back through pastedValue,
 * so a value the grid shows always pastes back as itself.
 *
 * Numbers understand Eastern Arabic digits (٠-٩), the Arabic decimal
 * separator (٫) and thousands separator (٬), Western grouping, and a
 * trailing percent sign (% or ٪ — a percent is a fraction: 12% is 0.12).
 * Dates are ISO (YYYY-MM-DD) ONLY in phase 1 (decision 17): DD/MM/YYYY is
 * ambiguous with MM/DD/YYYY, so a non-ISO date is rejected with a clear
 * reason instead of being guessed. Lists match the option value in Arabic
 * or English (case-insensitive); a free list (no options) takes the text.
 * C3-2: register options arrive as objects ({value, label_en, label_ar}) —
 * a pasted label resolves to the stored value.
 * Only the grid's inline types are pasteable (text, number, date, list);
 * yes_no, user and external_team are not inline-editable and are skipped.
 */

export type PastedFieldType = 'text' | 'number' | 'date' | 'list' | 'yes_no' | 'user' | 'external_team';

export interface PastedField {
  code: string;
  field_type: PastedFieldType;
  /** NULL = free list; an array of option texts; or {source: ...} (server-validated). */
  options?: unknown;
  derived?: boolean;
}

export type PasteFailure = 'empty' | 'type_not_pasteable' | 'not_a_number' | 'date_not_iso' | 'not_in_list';

export type PastedValue =
  | { ok: true; value: unknown }
  | { ok: false; reason: PasteFailure; detail: string };

const EASTERN_DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

function normaliseDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (d) => EASTERN_DIGITS[d] ?? d);
}

/** A pasted number, or null when the text is not a number. */
export function pastedNumber(text: string): number | null {
  let t = normaliseDigits(text.trim());
  if (t === '') return null;
  let percent = false;
  if (t.endsWith('%') || t.endsWith('٪')) {
    percent = true;
    t = t.slice(0, -1).trim();
  }
  t = t.replace(/٬/g, '').replace(/,/g, '').replace(/٫/g, '.').replace(/−/g, '-').replace(/[\s\u00a0]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return percent ? n / 100 : n;
}

/** A pasted date, or null unless it is a real ISO date (YYYY-MM-DD). */
export function pastedDate(text: string): string | null {
  const t = text.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return t;
}

/**
 * C3-2: a register list option as the client carries it (RegisterField.options):
 * the stored value plus its Arabic/English labels. A pasted label resolves to
 * the stored value — the grid shows labels, the database stores values.
 */
export interface ListOption {
  value: string;
  label_en?: string | null;
  label_ar?: string | null;
}

function optionText(o: unknown): string | null {
  if (typeof o === 'string') return o;
  if (o && typeof o === 'object') {
    const v = (o as ListOption).value;
    return typeof v === 'string' ? v : null;
  }
  return null;
}

/** A pasted list value: the matched option's stored value, or the text itself for a free list. Null when it matches nothing. */
export function pastedList(text: string, field: PastedField): string | null {
  const t = text.trim();
  const opts = field.options;
  if (Array.isArray(opts)) {
    const want = t.toLowerCase();
    for (const o of opts as unknown[]) {
      if (typeof o === 'string') {
        if (o.trim().toLowerCase() === want) return o;
        continue;
      }
      if (o && typeof o === 'object') {
        const opt = o as ListOption;
        const candidates = [opt.value, opt.label_en, opt.label_ar].filter(
          (x): x is string => typeof x === 'string' && x.trim() !== '',
        );
        if (candidates.some((c) => c.trim().toLowerCase() === want)) return opt.value;
      }
    }
    return null;
  }
  return t;
}

/** The display labels of a list field's options, in reading order (for series fill and header matching). */
export function listOptionLabels(field: PastedField, lang: string): Array<{ value: string; label: string }> {
  const opts = field.options;
  if (!Array.isArray(opts)) return [];
  const out: Array<{ value: string; label: string }> = [];
  for (const o of opts as unknown[]) {
    const value = optionText(o);
    if (value === null) continue;
    const label =
      o && typeof o === 'object'
        ? (lang === 'ar' && (o as ListOption).label_ar) || (o as ListOption).label_en || value
        : value;
    out.push({ value, label });
  }
  return out;
}

/** The value of pasted text for one field, or the reason it cannot be pasted. */
export function pastedValue(text: string, field: PastedField): PastedValue {
  if (text.trim() === '') return { ok: false, reason: 'empty', detail: text };
  switch (field.field_type) {
    case 'text':
      return { ok: true, value: text };
    case 'number': {
      const n = pastedNumber(text);
      return n === null
        ? { ok: false, reason: 'not_a_number', detail: text }
        : { ok: true, value: n };
    }
    case 'date': {
      const d = pastedDate(text);
      return d === null
        ? { ok: false, reason: 'date_not_iso', detail: text }
        : { ok: true, value: d };
    }
    case 'list': {
      const v = pastedList(text, field);
      return v === null
        ? { ok: false, reason: 'not_in_list', detail: text }
        : { ok: true, value: v };
    }
    default:
      return { ok: false, reason: 'type_not_pasteable', detail: text };
  }
}
