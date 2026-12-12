/**
 * C3-3 (migration 10424): copy with headers, multiple ranges, paste preview and header matching for register grids.
 * Everything here is pure (no React, no DOM, no request): the grid renders the selection and the preview dialog,
 * and a confirmed paste writes through the one-record update path, so the server stays the final judge.
 * A preview never writes; it only plans. Copy is a read: it carries the visible (translated) column names,
 * never the internal field codes, and only the cells the caller may already see.
 */
import { toTsv } from './rangeClip';

/** A register column as paste sees it (the catalogue only lists fields the caller may see). */
export interface PasteField {
  code: string;
  label_en: string;
  label_ar?: string | null;
  type: string;
  read_only?: boolean;
  locked?: boolean;
  options?: { value: string; label_en: string; label_ar?: string | null }[];
}

/** One source column of a pasted block and the register column it will write to (null = skipped, with the reason). */
export interface HeaderMapping {
  source: string;
  sourceIndex: number;
  target: string | null;
  /** How the match was made, shown in the preview so the person can trust or change it. */
  how: 'saved' | 'alias' | 'exact' | 'synonym' | 'fuzzy' | 'manual' | 'none';
  score: number;
  /** Why the column is skipped, when it is: no_match, duplicate_target, computed or locked_column. */
  reason?: string;
  /** The column a match pointed at but paste refuses to write (computed/derived or locked). */
  refusedTarget?: string;
}

/** A saved mapping: source header text -> field code, or null for "always skip this column". */
export type SavedMapping = Record<string, string | null>;

/** An organisation column synonym (Settings > Imports > Column names): a written name and the column it means. */
export interface HeaderAlias { alias: string; template_header: string; is_active?: boolean }

/** Normalise a header for matching: case, spacing, punctuation, Arabic letter forms, diacritics and digits. */
export function normaliseHeader(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n]!;
}

/** Similarity of two headers, 0..1 (1 = the same after normalising). */
export function headerScore(a: string, b: string): number {
  const x = normaliseHeader(a), y = normaliseHeader(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const xt = new Set(x.split(' ')), yt = new Set(y.split(' '));
  if ([...xt].every((t) => yt.has(t)) || [...yt].every((t) => xt.has(t))) return 0.9;
  if (x.startsWith(y) || y.startsWith(x)) return 0.85;
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length);
}

/**
 * Built-in Arabic/English synonyms: the words a spreadsheet uses for a register column, and the field codes they
 * mean. The risk register is the first application (risk, probability, impact, exposure, owner, response, status);
 * the generic rows serve every register. Organisation synonyms (HeaderAlias) are read before these.
 */
const SYNONYMS: { codes: string[]; words: string[] }[] = [
  { codes: ['risk', 'risk_title', 'title', 'name'], words: ['risk', 'risk title', 'risk name', 'الخطر', 'اسم الخطر', 'عنوان الخطر', 'المخاطرة'] },
  { codes: ['probability', 'likelihood'], words: ['probability', 'likelihood', 'chance', 'الاحتمال', 'احتمالية', 'احتمال الحدوث'] },
  { codes: ['impact', 'consequence'], words: ['impact', 'consequence', 'severity of impact', 'الأثر', 'التأثير', 'أثر الخطر'] },
  { codes: ['exposure', 'risk_level', 'score', 'risk_score'], words: ['exposure', 'risk exposure', 'risk level', 'risk score', 'التعرض', 'مستوى الخطر', 'درجة الخطر'] },
  { codes: ['owner', 'assignee', 'responsible'], words: ['owner', 'risk owner', 'assignee', 'responsible', 'المالك', 'المسؤول', 'صاحب الخطر'] },
  { codes: ['response', 'mitigation', 'action', 'treatment'], words: ['response', 'risk response', 'mitigation', 'treatment', 'الاستجابة', 'المعالجة', 'إجراء المعالجة'] },
  { codes: ['status', 'state'], words: ['status', 'state', 'الحالة', 'حالة الخطر'] },
  { codes: ['category', 'type'], words: ['category', 'type', 'الفئة', 'النوع', 'التصنيف'] },
  { codes: ['due_date', 'target_date', 'review_date'], words: ['due date', 'target date', 'review date', 'تاريخ الاستحقاق', 'التاريخ المستهدف', 'تاريخ المراجعة'] },
  { codes: ['code', 'ref', 'reference', 'number', 'no'], words: ['code', 'ref', 'reference', 'number', 'no', 'الرمز', 'المرجع', 'الرقم'] },
  { codes: ['description', 'details', 'remark', 'remarks', 'note', 'notes', 'comment'], words: ['description', 'details', 'remark', 'remarks', 'note', 'notes', 'comment', 'الوصف', 'التفاصيل', 'ملاحظة', 'ملاحظات', 'تعليق'] },
  { codes: ['amount', 'cost', 'value', 'budget'], words: ['amount', 'cost', 'value', 'budget', 'المبلغ', 'التكلفة', 'القيمة', 'الميزانية'] },
  { codes: ['percent', 'percentage', 'pct', 'progress'], words: ['percent', 'percentage', '%', 'progress', 'النسبة', 'نسبة الإنجاز', 'التقدم'] },
  { codes: ['priority'], words: ['priority', 'الأولوية'] },
  { codes: ['severity'], words: ['severity', 'الخطورة', 'الشدة'] },
  { codes: ['site', 'site_code'], words: ['site', 'site code', 'الموقع', 'رمز الموقع'] },
  { codes: ['region'], words: ['region', 'المنطقة'] },
  { codes: ['date', 'created', 'start_date'], words: ['date', 'start date', 'التاريخ', 'تاريخ البدء'] },
  { codes: ['end_date', 'finish_date'], words: ['end date', 'finish date', 'تاريخ الانتهاء'] },
];

const fieldNames = (f: PasteField): string[] => [f.code, f.label_en, ...(f.label_ar ? [f.label_ar] : [])];

/**
 * Match the source headers of a pasted block to register columns, by name and never by position.
 * Order: the person's saved mapping, the organisation synonyms, an exact visible name, a built-in synonym,
 * then a fuzzy match. A computed/derived (read-only) or locked column is refused with its reason, an
 * unmatched column is skipped with its reason, and two source columns never write the same target.
 */
export function matchHeaders(
  sourceHeaders: readonly string[],
  fields: readonly PasteField[],
  opts: { aliases?: readonly HeaderAlias[]; saved?: SavedMapping; headerMatching?: boolean } = {},
): HeaderMapping[] {
  const byCode = new Map(fields.map((f) => [f.code, f]));
  const used = new Set<string>();
  const out: HeaderMapping[] = [];
  const refuse = (m: HeaderMapping, f: PasteField): HeaderMapping =>
    ({ ...m, target: null, refusedTarget: f.code, reason: f.read_only ? 'computed' : 'locked_column' });
  const claim = (m: HeaderMapping, f: PasteField): HeaderMapping => {
    if (f.read_only || f.locked) return refuse(m, f);
    if (used.has(f.code)) return { ...m, target: null, reason: 'duplicate_target' };
    used.add(f.code);
    return { ...m, target: f.code };
  };

  sourceHeaders.forEach((source, sourceIndex) => {
    const base: HeaderMapping = { source, sourceIndex, target: null, how: 'none', score: 0, reason: 'no_match' };
    if (opts.headerMatching === false) { out.push({ ...base, reason: 'matching_off' }); return; }
    const norm = normaliseHeader(source);
    if (!norm) { out.push({ ...base, reason: 'empty_header' }); return; }

    const saved = opts.saved?.[source] ?? opts.saved?.[norm];
    if (saved !== undefined) {
      if (saved === null) { out.push({ ...base, how: 'saved', score: 1, reason: 'skipped_saved' }); return; }
      const f = byCode.get(saved);
      if (f) { out.push(claim({ ...base, how: 'saved', score: 1, reason: undefined }, f)); return; }
    }
    for (const a of opts.aliases ?? []) {
      if (a.is_active === false || normaliseHeader(a.alias) !== norm) continue;
      const f = byCode.get(a.template_header)
        ?? fields.find((x) => fieldNames(x).some((n) => normaliseHeader(n) === normaliseHeader(a.template_header)));
      if (f) { out.push(claim({ ...base, how: 'alias', score: 1, reason: undefined }, f)); return; }
    }
    const exact = fields.find((f) => fieldNames(f).some((n) => normaliseHeader(n) === norm));
    if (exact) { out.push(claim({ ...base, how: 'exact', score: 1, reason: undefined }, exact)); return; }
    for (const syn of SYNONYMS) {
      if (!syn.words.some((w) => normaliseHeader(w) === norm)) continue;
      const f = syn.codes.map((c) => byCode.get(c)).find(Boolean)
        ?? fields.find((x) => syn.codes.some((c) => headerScore(x.code, c) >= 0.9));
      if (f) { out.push(claim({ ...base, how: 'synonym', score: 0.95, reason: undefined }, f)); return; }
    }
    let best: PasteField | null = null, bestScore = 0;
    for (const f of fields) {
      for (const n of fieldNames(f)) {
        const s = headerScore(source, n);
        if (s > bestScore) { bestScore = s; best = f; }
      }
    }
    if (best && bestScore >= 0.82) { out.push(claim({ ...base, how: 'fuzzy', score: bestScore, reason: undefined }, best)); return; }
    out.push(base);
  });
  return out;
}

/** Is the first pasted row a header row? At least half of its non-empty cells name a register column. */
export function detectHeaderRow(
  firstRow: readonly string[],
  fields: readonly PasteField[],
  opts: { aliases?: readonly HeaderAlias[]; saved?: SavedMapping; headerMatching?: boolean } = {},
): boolean {
  const nonEmpty = firstRow.filter((c) => c.trim() !== '');
  if (!nonEmpty.length || opts.headerMatching === false) return false;
  const matched = matchHeaders(firstRow, fields, opts).filter((m) => m.target || m.refusedTarget).length;
  return matched > 0 && matched * 2 >= nonEmpty.length;
}

/** The words a spreadsheet uses for a probability/impact level, and the 1..5 value each one means. */
const LEVEL_WORDS: Record<string, number> = {
  'very low': 1, low: 2, medium: 3, moderate: 3, high: 4, 'very high': 5,
  'منخفض جدا': 1, 'منخفض': 2, 'متوسط': 3, 'عال': 4, 'عالي': 4, 'مرتفع': 5, 'عال جدا': 5,
};

const arabicDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export type Converted = { ok: true; value: unknown } | { ok: false; reason: string };

/** Read one pasted cell by the target field's type. The server validates again; this only plans the preview. */
export function convertValue(field: PasteField, raw: string): Converted {
  const text = raw.trim();
  if (text === '') return { ok: false, reason: 'empty' };
  const level = LEVEL_WORDS[normaliseHeader(text)];
  const isLevelField = /^(probability|likelihood|impact|consequence)$/.test(field.code);
  switch (field.type) {
    case 'text': case 'textarea': case 'long_text':
      return { ok: true, value: text };
    case 'number': case 'integer': case 'decimal': case 'currency': {
      if (isLevelField && level !== undefined) return { ok: true, value: level };
      const n = Number(arabicDigits(text).replace(/[,٬\s]/g, ''));
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, reason: 'unparseable' };
    }
    case 'percentage': {
      const pct = text.endsWith('%') || text.endsWith('٪');
      const n = Number(arabicDigits(text.replace(/[%٪]\s*$/, '')).replace(/[,٬\s]/g, ''));
      if (!Number.isFinite(n)) return { ok: false, reason: 'unparseable' };
      return { ok: true, value: pct || n > 1 ? n / 100 : n };
    }
    case 'date': case 'datetime': {
      const iso = arabicDigits(text).match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (iso) return { ok: true, value: `${iso[1]}-${iso[2]}-${iso[3]}` };
      const dmy = arabicDigits(text).match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
      if (dmy) return { ok: true, value: `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}` };
      return { ok: false, reason: 'unparseable' };
    }
    case 'yes_no': {
      const n = normaliseHeader(text);
      if (['yes', 'true', '1', 'نعم'].includes(n)) return { ok: true, value: true };
      if (['no', 'false', '0', 'لا'].includes(n)) return { ok: true, value: false };
      return { ok: false, reason: 'unparseable' };
    }
    case 'list': case 'multi_list': {
      const options = field.options ?? [];
      const one = (part: string): string | null => {
        const p = part.trim();
        const hit = options.find((o) => [o.value, o.label_en, o.label_ar ?? ''].some((n) => normaliseHeader(n) === normaliseHeader(p)));
        if (hit) return hit.value;
        if (isLevelField) {
          const lv = LEVEL_WORDS[normaliseHeader(p)];
          if (lv !== undefined) {
            const byLevel = options.find((o) => o.value === String(lv))
              ?? options.find((o) => LEVEL_WORDS[normaliseHeader(o.label_en)] === lv || LEVEL_WORDS[normaliseHeader(o.label_ar ?? '')] === lv);
            if (byLevel) return byLevel.value;
          }
        }
        return options.length ? null : p;
      };
      if (field.type === 'list') {
        const v = one(text);
        return v === null ? { ok: false, reason: 'unparseable' } : { ok: true, value: v };
      }
      const parts = text.split(/[,;،]/).map(one);
      return parts.some((p) => p === null) ? { ok: false, reason: 'unparseable' } : { ok: true, value: parts };
    }
    default:
      return { ok: false, reason: 'unsupported' };
  }
}

export interface PastePlanCell { recordIndex: number; recordId: string; code: string; value: unknown; raw: string; sourceIndex: number }
export interface PastePlanSkip { recordIndex: number; sourceIndex: number; code: string | null; raw: string; reason: string }
export interface PastePlan {
  cells: PastePlanCell[];
  skipped: PastePlanSkip[];
  /** Every pasted cell, written or skipped (the size the preview threshold and the 5,000 cap judge). */
  cellCount: number;
  tooLarge: boolean;
  byReason: Record<string, number>;
}

/**
 * Plan a paste against the loaded rows, starting at the anchor row: which cells would be written and which
 * skipped, each with its reason (unmatched column, computed, locked column, frozen record, no edit right,
 * a value that does not read as the field's type, empty, or past the loaded rows). Planning writes nothing.
 */
export function planPaste(args: {
  rows: readonly (readonly string[])[];
  mapping: readonly HeaderMapping[];
  fields: readonly PasteField[];
  records: readonly { id: string; locked?: boolean; canEdit: boolean }[];
  startRow?: number;
  maxCells?: number;
}): PastePlan {
  const maxCells = args.maxCells ?? 5000;
  const byCode = new Map(args.fields.map((f) => [f.code, f]));
  const cells: PastePlanCell[] = [], skipped: PastePlanSkip[] = [];
  let cellCount = 0;
  args.rows.forEach((row, i) => {
    const recordIndex = (args.startRow ?? 0) + i;
    const record = args.records[recordIndex];
    row.forEach((raw, sourceIndex) => {
      cellCount++;
      const m = args.mapping[sourceIndex];
      const skip = (reason: string, code: string | null = m?.target ?? m?.refusedTarget ?? null) =>
        skipped.push({ recordIndex, sourceIndex, code, raw, reason });
      if (!m || !m.target) { skip(m?.reason ?? 'no_match'); return; }
      const field = byCode.get(m.target);
      if (!field) { skip('no_match'); return; }
      if (field.read_only) { skip('computed', field.code); return; }
      if (field.locked) { skip('locked_column', field.code); return; }
      if (!record) { skip('beyond_rows', field.code); return; }
      if (record.locked) { skip('frozen_record', field.code); return; }
      if (!record.canEdit) { skip('no_edit', field.code); return; }
      const converted = convertValue(field, raw);
      if (!converted.ok) { skip(converted.reason, field.code); return; }
      cells.push({ recordIndex, recordId: record.id, code: field.code, value: converted.value, raw, sourceIndex });
    });
  });
  const byReason: Record<string, number> = {};
  for (const s of skipped) byReason[s.reason] = (byReason[s.reason] ?? 0) + 1;
  return { cells, skipped, cellCount, tooLarge: cellCount > maxCells, byReason };
}

/** The organisation paste settings (Settings > Screens > Tables, riding the Display defaults). */
export interface PasteSettings { paste_preview_mandatory: boolean; paste_preview_threshold: number; paste_header_matching: boolean }
export const PASTE_SETTINGS_SEED: PasteSettings = { paste_preview_mandatory: true, paste_preview_threshold: 100, paste_header_matching: true };

/** Only the known paste keys with a valid value; anything else stored is dropped, never trusted. */
export function cleanPasteSettings(d: unknown): PasteSettings {
  const x = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>;
  const threshold = typeof x.paste_preview_threshold === 'number' && Number.isInteger(x.paste_preview_threshold)
    && x.paste_preview_threshold >= 1 && x.paste_preview_threshold <= 5000
    ? x.paste_preview_threshold : PASTE_SETTINGS_SEED.paste_preview_threshold;
  return {
    paste_preview_mandatory: typeof x.paste_preview_mandatory === 'boolean' ? x.paste_preview_mandatory : PASTE_SETTINGS_SEED.paste_preview_mandatory,
    paste_preview_threshold: threshold,
    paste_header_matching: typeof x.paste_header_matching === 'boolean' ? x.paste_header_matching : PASTE_SETTINGS_SEED.paste_header_matching,
  };
}

/**
 * Must the preview open before this paste writes? Yes when the organisation made it mandatory above its cell
 * threshold (100 by default), and always when a column is unmatched or refused — the person decides the
 * mapping in the dialog instead of discovering a silent skip afterwards.
 */
export function previewRequired(cellCount: number, mapping: readonly HeaderMapping[], settings: PasteSettings): boolean {
  if (mapping.some((m) => !m.target && m.reason !== 'skipped_saved')) return true;
  return settings.paste_preview_mandatory && cellCount > settings.paste_preview_threshold;
}

/** A rectangle of the loaded grid (rows and columns, inclusive). */
export interface CellRect { r0: number; r1: number; c0: number; c1: number }
export const rectOf = (a: { r: number; c: number }, b: { r: number; c: number }): CellRect =>
  ({ r0: Math.min(a.r, b.r), r1: Math.max(a.r, b.r), c0: Math.min(a.c, b.c), c1: Math.max(a.c, b.c) });
export const inRect = (rect: CellRect, r: number, c: number): boolean => r >= rect.r0 && r <= rect.r1 && c >= rect.c0 && c <= rect.c1;
export const inAnyRect = (rects: readonly CellRect[], r: number, c: number): boolean => rects.some((x) => inRect(x, r, c));

/** How many distinct cells the ranges cover (overlaps count once), for the selection announcement. */
export function rangeCellCount(rects: readonly CellRect[]): number {
  const seen = new Set<string>();
  for (const x of rects) for (let r = x.r0; r <= x.r1; r++) for (let c = x.c0; c <= x.c1; c++) seen.add(`${r}:${c}`);
  return seen.size;
}

/**
 * The clipboard text of one or more ranges. With headers, each range is preceded by its visible (translated)
 * column names — never the internal codes — so the block pastes into a spreadsheet or a report as it shows,
 * and pastes back here by header matching. Ranges are separated by a blank line.
 */
export function rangesToTsv(
  grid: readonly (readonly string[])[],
  headers: readonly string[],
  rects: readonly CellRect[],
  withHeaders: boolean,
): string {
  return rects.map((x) => {
    const rows: string[][] = [];
    if (withHeaders) rows.push(headers.slice(x.c0, x.c1 + 1));
    for (let r = x.r0; r <= x.r1; r++) rows.push((grid[r] ?? []).slice(x.c0, x.c1 + 1));
    return toTsv(rows);
  }).join('\n\n');
}

/** Only a well-formed saved mapping (header text -> code or null); anything else stored is dropped. */
export function cleanSavedMapping(d: unknown): SavedMapping {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return {};
  const out: SavedMapping = {};
  for (const [k, v] of Object.entries(d as Record<string, unknown>)) {
    if (k.trim() && (v === null || (typeof v === 'string' && v.trim()))) out[k] = v as string | null;
  }
  return out;
}
