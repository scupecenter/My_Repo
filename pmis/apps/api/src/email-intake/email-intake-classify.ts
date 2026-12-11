import type { FreeTable } from '../master-import/free-layout';

/**
 * C5-7 (migration 10520): the email attachment classifier. It scores the header row of each table the free-layout reader
 * found against the imports.inbox rules (the DI-7 rule schema M5-4 owns: {enabled, min_score, rules: [{kind, words}]}),
 * so a mailed spreadsheet is classified by exactly the same rules as a file dropped in the inbox box — there is no second
 * parser and no second rule set. When M5-4 lands its inbox-classify.ts, this module is the seam to consolidate with: the
 * score function, the tie-break and the skip reasons are the same contract.
 */
export interface InboxRule {
  kind: 'site' | 'contractor' | 'user';
  words: string[];
}
export interface InboxRules {
  enabled: boolean;
  min_score: number;
  rules: InboxRule[];
}
export type ClassifyReason = 'ok' | 'no_rule_matched' | 'below_min_score' | 'no_values';
export interface ClassifiedTable {
  sheet: string;
  title: string | null;
  header_row: number;
  kind: 'site' | 'contractor' | 'user' | null;
  score: number;
  matched_words: string[];
  reason: ClassifyReason;
  /** The values of the first column, in order, de-duplicated (the names a table carries). */
  values: string[];
}

/** Arabic diacritics and tatweel are stripped, alef forms unified, case folded: a header matches its rule word either way. */
export const normalizeWord = (s: string): string =>
  s
    .replace(/[ً-ٰٓـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .trim();

const headerWords = (h: string): string[] =>
  h
    .split(/[^\p{L}\p{N}]+/u)
    .map(normalizeWord)
    .filter(Boolean);

/**
 * Score one header row against the rules. A rule scores one point per rule word that appears in the headers. The best
 * kind wins; a tie is broken by the fixed order site, then contractor, then user, so the same file always classifies the
 * same way. Below the minimum score the table is skipped (below_min_score); with no word matching any rule it is skipped
 * as no_rule_matched — both are reported, never silently dropped.
 */
export function classifyHeaders(headers: string[], rules: InboxRules): { kind: 'site' | 'contractor' | 'user' | null; score: number; matched_words: string[]; reason: ClassifyReason } {
  const words = new Set(headers.flatMap(headerWords));
  let best: { kind: 'site' | 'contractor' | 'user'; score: number; matched: string[] } | null = null;
  const order: ('site' | 'contractor' | 'user')[] = ['site', 'contractor', 'user'];
  for (const kind of order) {
    for (const rule of rules.rules.filter((r) => r.kind === kind)) {
      const matched = [...new Set(rule.words.map(normalizeWord).filter((w) => w !== '' && words.has(w)))];
      const score = matched.length;
      if (score === 0) continue;
      if (best === null || score > best.score) best = { kind, score, matched };
    }
  }
  if (best === null) return { kind: null, score: 0, matched_words: [], reason: 'no_rule_matched' };
  if (best.score < rules.min_score) return { kind: null, score: best.score, matched_words: best.matched, reason: 'below_min_score' };
  return { kind: best.kind, score: best.score, matched_words: best.matched, reason: 'ok' };
}

/** The values of the first column of a table: trimmed, de-duplicated in order, at most 500 (the intake_stage limit). */
export function firstColumnValues(table: FreeTable): string[] {
  const first = table.columns[0];
  if (!first) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const row of table.rows) {
    const v = row.values[first.key];
    if (typeof v !== 'string') continue;
    const t = v.trim();
    if (t === '' || seen.has(normalizeWord(t))) continue;
    seen.add(normalizeWord(t));
    out.push(t);
    if (out.length >= 500) break;
  }
  return out;
}

export function classifyTable(table: FreeTable, rules: InboxRules): ClassifiedTable {
  const headers = table.columns.map((c) => c.header);
  const values = firstColumnValues(table);
  if (values.length === 0) {
    return { sheet: table.sheet, title: table.title, header_row: table.header_row, kind: null, score: 0, matched_words: [], reason: 'no_values', values };
  }
  const c = classifyHeaders(headers, rules);
  return { sheet: table.sheet, title: table.title, header_row: table.header_row, kind: c.kind, score: c.score, matched_words: c.matched_words, reason: c.reason, values };
}

/** The tables of one attachment that hold a single column of names but matched no rule: the paste preview, not the queue. */
export function previewNames(tables: ClassifiedTable[], alreadyStaged: Set<string>): { sheet: string; names: string[] }[] {
  const out: { sheet: string; names: string[] }[] = [];
  for (const t of tables) {
    if (t.reason === 'ok') continue;
    const names = t.values.filter((v) => !alreadyStaged.has(normalizeWord(v)));
    if (names.length > 0) out.push({ sheet: t.sheet, names });
  }
  return out;
}
