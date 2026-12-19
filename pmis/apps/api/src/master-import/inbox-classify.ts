import type { FreeTable } from './free-layout';
import { headerKey } from './free-layout';

/**
 * Data intake DI-7: which kind of names a table of a spreadsheet holds. Pure: no database, nothing is written or linked. The rules are the setting imports.inbox
 * (header words per kind). A header equal to a word scores 3, a header that contains a word as whole words scores 2. The best column of the table for the best
 * kind is taken when its score reaches min_score; a table with no such column is left out with a reason, never guessed.
 */
export type InboxKind = 'site' | 'contractor' | 'user';
export interface InboxRule { kind: InboxKind; words: string[] }
export interface InboxConfig { enabled: boolean; min_score: number; rules: InboxRule[] }
export interface InboxTablePlan {
  sheet: string;
  header_row: number;
  kind: InboxKind | null;
  column: string | null;
  score: number;
  values: { value: string; source: string }[];
  rows: number;
  skipped_reason: 'no_rule_matched' | 'below_min_score' | 'no_values' | null;
}

const words = (s: string): string[] => headerKey(s).split('_').filter(Boolean);

/** Score of one header against one rule: 3 for the same words, 2 when the header holds the words of a rule word in a row, else 0. */
export function headerScore(header: string, rule: InboxRule): number {
  const h = words(header);
  const hs = h.join(' ');
  let best = 0;
  for (const w of rule.words) {
    const ws = words(w).join(' ');
    if (!ws) continue;
    if (ws === hs) return 3;
    if (` ${hs} `.includes(` ${ws} `)) best = Math.max(best, 2);
  }
  return best;
}

export function classifyTable(t: FreeTable, cfg: InboxConfig): InboxTablePlan {
  const base = { sheet: t.sheet, header_row: t.header_row, rows: t.rows.length };
  let best: { kind: InboxKind; key: string; header: string; score: number } | null = null;
  for (const c of t.columns) {
    if (c.type === 'number' || c.type === 'empty') continue;
    for (const r of cfg.rules) {
      const s = headerScore(c.header, r);
      if (s > 0 && (!best || s > best.score)) best = { kind: r.kind, key: c.key, header: c.header, score: s };
    }
  }
  if (!best) return { ...base, kind: null, column: null, score: 0, values: [], skipped_reason: 'no_rule_matched' };
  if (best.score < cfg.min_score) return { ...base, kind: best.kind, column: best.header, score: best.score, values: [], skipped_reason: 'below_min_score' };
  const seen = new Set<string>();
  const values: { value: string; source: string }[] = [];
  for (const r of t.rows) {
    const raw = r.values[best.key];
    const v = raw === null || raw === undefined ? '' : String(raw).trim();
    if (!v || v.length > 200 || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    values.push({ value: v, source: `${t.sheet} row ${r.row_no}`.slice(0, 200) });
  }
  if (!values.length) return { ...base, kind: best.kind, column: best.header, score: best.score, values: [], skipped_reason: 'no_values' };
  return { ...base, kind: best.kind, column: best.header, score: best.score, values, skipped_reason: null };
}
