/**
 * Smart import wizard (FR-16), the pure rules: no database, no file. The cleaning helpers (cleanCell, closest, parseDay) now live in ./cell-clean, shared with paste in the web (E4), and are re-exported here unchanged. Three helpers the wizard service runs over a file that is NOT in the issued layout:
 *   mapColumns   which column of the file is which column of the template, by name and by meaning (the same alias table the upload uses, then a likeness score);
 *   cleanCell    suggested cleanup of one value: whitespace, dates, numbers, yes/no, and a label that is a variant of a list value;
 *   closest      the list values nearest to a value that matches none.
 * Nothing here decides a right or a rule: the cleaned rows are written into the issued template layout and go through the normal upload, which decides every row again.
 */
import { fold, likeness, type WizCol } from './cell-clean';
export { fold, likeness, parseDay, closest, cleanCell } from './cell-clean';
export type { WizCol, FixKind, Fix, Cleaned, CleanOpts } from './cell-clean';

export type MapHow = 'exact' | 'alias' | 'similar';
export interface ColumnMatch { code: string; header: string; source: number | null; source_header: string | null; how: MapHow | null; score: number }

/** A word-set match: every word of the shorter header is in the longer one ("Site ID" in "Site ID (code)"). */
function contained(a: string, b: string): boolean {
  const x = fold(a).split(' ').filter(Boolean), y = fold(b).split(' ').filter(Boolean);
  if (!x.length || !y.length) return false;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return s.length >= 1 && s.every((w) => l.includes(w)) && s.join('').length >= 3;
}

export const MAP_MIN_SCORE = 0.72;

/**
 * Each column of the template that a person types (not derived, not an id) gets at most one column of the file, and each column of the file is used once.
 * Order of the tests: the exact label, an alias of the column, the words of one inside the other, the letter-pair likeness at or above MAP_MIN_SCORE.
 * The best pairs are taken first, so a column does not take a header that fits another column better.
 */
export function mapColumns(cols: WizCol[], sourceHeaders: string[], aliasesByCode: Map<string, string[]>): ColumnMatch[] {
  const cand: { ci: number; si: number; how: MapHow; score: number }[] = [];
  cols.forEach((c, ci) => {
    if (c.derived || c.kind === 'record_id' || c.kind === 'info') return;
    sourceHeaders.forEach((h, si) => {
      if (!h || !h.trim()) return;
      if (fold(h) === fold(c.header) || fold(h) === fold(c.code)) { cand.push({ ci, si, how: 'exact', score: 1 }); return; }
      if ((aliasesByCode.get(c.code) ?? []).some((a) => fold(a) === fold(h))) { cand.push({ ci, si, how: 'alias', score: 0.95 }); return; }
      const names = [c.header, ...(aliasesByCode.get(c.code) ?? [])];
      if (names.some((n) => contained(n, h))) { cand.push({ ci, si, how: 'similar', score: 0.8 }); return; }
      const best = Math.max(...names.map((n) => likeness(n, h)));
      if (best >= MAP_MIN_SCORE) cand.push({ ci, si, how: 'similar', score: Math.round(best * 100) / 100 });
    });
  });
  cand.sort((a, b) => b.score - a.score || a.ci - b.ci || a.si - b.si);
  const usedC = new Set<number>(), usedS = new Set<number>();
  const pick = new Map<number, (typeof cand)[number]>();
  for (const k of cand) {
    if (usedC.has(k.ci) || usedS.has(k.si)) continue;
    usedC.add(k.ci); usedS.add(k.si); pick.set(k.ci, k);
  }
  return cols.map((c, ci) => {
    const k = pick.get(ci);
    return { code: c.code, header: c.header, source: k ? k.si : null, source_header: k ? sourceHeaders[k.si] ?? null : null, how: k ? k.how : null, score: k ? k.score : 0 };
  });
}
