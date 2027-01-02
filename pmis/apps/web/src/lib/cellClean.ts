/**
 * The cell cleaning rules, pure (no database, no file, no import): the ONE
 * source for paste and fill-down into a table (E4, pmis/apps/web). The API
 * wizard cleaning reads the same shared date/digit rules
 * (packages/contracts document-engine.shared); there is no second copy.
 *   cleanCell  suggested cleanup of one value: whitespace, dates, numbers, yes/no, and a label that is a variant of a list value;
 *   closest    the list values nearest to a value that matches none.
 * Nothing here decides a right or a rule: the screen decides what is written.
 */

import { parseDay, toLatinDigits, type FixKind } from '../../../../packages/contracts/src/shared/document-engine.shared';

export { parseDay, toLatinDigits };
export type { FixKind };

export interface WizCol { code: string; header: string; type: string; kind: string; options?: string[]; derived?: boolean; multiple?: boolean; allow_other?: boolean }

/** Lower case, no accents or tashkeel, punctuation and repeated spaces folded to one space. */
export function fold(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f\u0640]/g, '').replace(/[\u00a0\u200b-\u200f\u202a-\u202e]/g, ' ')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const t = ` ${s} `;
  for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); }
  return m;
}

/** Dice coefficient of the letter pairs, 0 to 1. */
export function likeness(a: string, b: string): number {
  const x = fold(a), y = fold(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const gx = bigrams(x), gy = bigrams(y);
  let hit = 0, nx = 0, ny = 0;
  for (const [g, n] of gx) { nx += n; hit += Math.min(n, gy.get(g) ?? 0); }
  for (const n of gy.values()) ny += n;
  return (2 * hit) / (nx + ny);
}

export interface Fix { kind: FixKind; before: string; after: string }
export interface Cleaned { value: unknown; fixes: Fix[]; unmatched: boolean }




const YES = new Set(['yes', 'y', 'true', '1', 'x', 'نعم']);
const NO = new Set(['no', 'n', 'false', '0', 'لا']);

/** The list values nearest to a value, best first (at most `n`, at or above 0.6). */
export function closest(value: string, options: string[], n = 3): { option: string; score: number }[] {
  return options.map((option) => ({ option, score: Math.round(likeness(value, option) * 100) / 100 })).filter((x) => x.score >= 0.6).sort((a, b) => b.score - a.score).slice(0, n);
}

export interface CleanOpts { whitespace: boolean; dates: boolean; lists: boolean }

/** One cell. A value that needs no change comes back unchanged with no fix. Only the kinds switched on in `opts` are applied. */
export function cleanCell(col: WizCol, raw: unknown, opts: CleanOpts): Cleaned {
  if (raw === null || raw === undefined) return { value: null, fixes: [], unmatched: false };
  if (raw instanceof Date) return { value: col.type === 'date' ? raw.toISOString().slice(0, 10) : raw.toISOString(), fixes: [], unmatched: false };
  if (typeof raw !== 'string') return { value: raw, fixes: [], unmatched: false };
  const fixes: Fix[] = [];
  let v = raw;
  if (opts.whitespace) {
    const w = v.replace(/[\u00a0\u200b-\u200f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (w !== v) { fixes.push({ kind: 'whitespace', before: v, after: w }); v = w; }
  }
  if (v === '') return { value: null, fixes, unmatched: false };
  if (col.type === 'date' && opts.dates) {
    const d = parseDay(v);
    if (d && d !== v) { fixes.push({ kind: 'date', before: v, after: d }); v = d; }
    return { value: v, fixes, unmatched: d === null && !/^\d{4}-\d{2}-\d{2}$/.test(v) };
  }
  if (col.type === 'number' && opts.dates) {
    const n = toLatinDigits(v).replace(/[,\s]/g, '');
    if (n !== v && Number.isFinite(Number(n)) && n !== '') { fixes.push({ kind: 'number', before: v, after: n }); return { value: Number(n), fixes, unmatched: false }; }
    return { value: Number.isFinite(Number(v)) && v !== '' ? Number(v) : v, fixes, unmatched: !Number.isFinite(Number(v)) };
  }
  if (col.type === 'yes_no' && opts.lists) {
    const k = fold(v);
    const a = YES.has(k) ? 'Yes' : NO.has(k) ? 'No' : null;
    if (a && a !== v) fixes.push({ kind: 'yes_no', before: v, after: a });
    return { value: a ?? v, fixes, unmatched: a === null };
  }
  if (col.options && col.options.length > 0 && opts.lists && col.kind !== 'record_id') {
    const parts = col.multiple ? v.split(';').map((x) => x.trim()).filter(Boolean) : [v];
    let unmatched = false;
    const out = parts.map((p) => {
      if (col.options!.includes(p)) return p;
      const hit = col.options!.filter((o) => fold(o) === fold(p));
      if (hit.length === 1) { fixes.push({ kind: 'list', before: p, after: hit[0]! }); return hit[0]!; }
      if (!col.allow_other) unmatched = true;
      return p;
    });
    return { value: out.join(col.multiple ? '; ' : ''), fixes, unmatched };
  }
  return { value: v, fixes, unmatched: false };
}
