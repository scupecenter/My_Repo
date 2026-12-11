import { listOptionLabels, pastedDate, pastedNumber, type PastedField } from './rangePaste';

/**
 * C3-2 — the fill family: drag fill handle + sequential fill.
 *
 * A series is inferred from TWO anchor cells, never one (a single anchor
 * only copies — one value carries no step). The inferred values are display
 * texts: the writer parses them back through pastedValue, so a value the
 * grid shows always fills back as itself.
 *
 * Kinds, in the order they are tried:
 *   number    two numbers: step = second − first (0 = copy)
 *   date      two ISO dates: a day step, or a month step when the two are
 *             the same day-of-month in consecutive months
 *   weekday   two weekday names (English or Arabic): the next days in turn
 *   list      two consecutive options of a list field: the options in turn
 *             (wraps at the end of the catalogue)
 *   copy      anything else: the first anchor, repeated
 *
 * The organisation default (grid_menus.fill_pattern, 'series') picks
 * series inference; 'copy' always copies the first anchor. RTL: the fill
 * handle sits at the inline end of the selection, so the drag direction
 * follows the reading direction; the values never depend on direction.
 */

export type FillPattern = 'copy' | 'series';
export type SeriesKind = 'number' | 'date' | 'weekday' | 'list' | 'copy';

export interface SeriesSpec {
  kind: SeriesKind;
  /** number: the step; date: days (or months when monthStep); weekday/list: the step in the cycle. */
  step: number;
  /** date: true when the step counts months, not days. */
  monthStep?: boolean;
  /** weekday: the index of the second anchor (0 = Monday); list: the index of the second anchor option. */
  startIndex?: number;
  /** list: the option values in catalogue order (the series cycles through them). */
  cycle?: string[];
  /** list: the display label of each option value, in the grid language. */
  cycleLabels?: string[];
}

const WEEKDAYS_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const WEEKDAYS_AR = ['الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'];

function weekdayIndex(text: string): number | null {
  const t = text.trim().toLowerCase();
  const en = WEEKDAYS_EN.findIndex((d) => d.toLowerCase() === t);
  if (en >= 0) return en;
  const ar = WEEKDAYS_AR.findIndex((d) => d === text.trim());
  return ar >= 0 ? ar : null;
}

function weekdayName(index: number, lang: string): string {
  const i = ((index % 7) + 7) % 7;
  return (lang === 'ar' ? WEEKDAYS_AR : WEEKDAYS_EN)[i]!;
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1 + months, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d!, last));
  return dt.toISOString().slice(0, 10);
}

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '';
  const r = Math.round(n * 1e10) / 1e10;
  return String(r);
}

/** The series of two anchor display texts, or null when they carry no pattern (copy instead). */
export function inferSeries(anchors: string[], field: PastedField, lang: string): SeriesSpec | null {
  if (anchors.length < 2) return null;
  const [a, b] = anchors as [string, string];

  const na = pastedNumber(a);
  const nb = pastedNumber(b);
  if (na !== null && nb !== null) {
    const step = nb - na;
    return step === 0 ? null : { kind: 'number', step };
  }

  const da = pastedDate(a);
  const db = pastedDate(b);
  if (da && db) {
    const [ya, ma, dda] = da.split('-').map(Number);
    const [yb, mb, ddb] = db.split('-').map(Number);
    const months = (yb! - ya!) * 12 + (mb! - ma!);
    if (dda === ddb && Math.abs(months) === 1) return { kind: 'date', step: months, monthStep: true };
    const days = Math.round((Date.parse(`${db}T00:00:00Z`) - Date.parse(`${da}T00:00:00Z`)) / 86400000);
    return days === 0 ? null : { kind: 'date', step: days };
  }

  const wa = weekdayIndex(a);
  const wb = weekdayIndex(b);
  if (wa !== null && wb !== null) {
    const step = ((wb - wa) % 7 + 7) % 7;
    return step === 0 ? null : { kind: 'weekday', step, startIndex: wb };
  }

  if (field.field_type === 'list') {
    const opts = listOptionLabels(field, lang);
    const ia = opts.findIndex((o) => o.label.trim().toLowerCase() === a.trim().toLowerCase() || o.value === a.trim());
    const ib = opts.findIndex((o) => o.label.trim().toLowerCase() === b.trim().toLowerCase() || o.value === b.trim());
    if (ia >= 0 && ib >= 0 && opts.length > 1) {
      const step = ((ib - ia) % opts.length + opts.length) % opts.length;
      if (step !== 0) {
        return { kind: 'list', step, startIndex: ib, cycle: opts.map((o) => o.value), cycleLabels: opts.map((o) => o.label) };
      }
    }
  }
  return null;
}

/** The display texts of `count` filled cells after the anchors, for one column. */
export function seriesValues(spec: SeriesSpec | null, anchors: string[], count: number, lang: string): string[] {
  const out: string[] = [];
  const first = anchors[0] ?? '';
  if (!spec) {
    for (let i = 0; i < count; i++) out.push(first);
    return out;
  }
  switch (spec.kind) {
    case 'number': {
      const start = pastedNumber(anchors[anchors.length - 1]!) ?? 0;
      for (let i = 1; i <= count; i++) out.push(fmtNum(start + spec.step * i));
      return out;
    }
    case 'date': {
      const last = pastedDate(anchors[anchors.length - 1]!) ?? '';
      for (let i = 1; i <= count; i++) {
        out.push(spec.monthStep ? addMonths(last, spec.step * i) : addDays(last, spec.step * i));
      }
      return out;
    }
    case 'weekday': {
      const start = spec.startIndex ?? 0;
      for (let i = 1; i <= count; i++) out.push(weekdayName(start + spec.step * i, lang));
      return out;
    }
    case 'list': {
      const cycle = spec.cycle ?? [];
      const labels = spec.cycleLabels ?? cycle;
      const start = spec.startIndex ?? 0;
      for (let i = 1; i <= count; i++) {
        const idx = ((start + spec.step * i) % cycle.length + cycle.length) % cycle.length;
        out.push(labels[idx] ?? cycle[idx] ?? '');
      }
      return out;
    }
    default: {
      for (let i = 0; i < count; i++) out.push(first);
      return out;
    }
  }
}

/**
 * The fill of one column: `count` display texts for the cells below the
 * anchors. 'copy' always repeats the first anchor; 'series' infers a
 * pattern from two anchors and copies when there is none.
 */
export function fillColumn(anchors: string[], count: number, field: PastedField, pattern: FillPattern, lang: string): string[] {
  if (pattern === 'copy' || anchors.length < 2) return seriesValues(null, anchors, count, lang);
  return seriesValues(inferSeries(anchors, field, lang), anchors, count, lang);
}
