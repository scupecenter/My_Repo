import type { FreeTable } from './free-layout';

/**
 * Data intake DI-7 (migration 10032): the file inbox classifier. Pure: no database, no writes. It takes the tables the free-layout reader
 * (DI-6) found in a spreadsheet and says, for each table, which kind of names it holds (site, contractor, user, demand or project), with its
 * score, and which names it holds — or why it is skipped. The API stores the site, contractor and user tables in the review queue (DI-3);
 * demand and project tables are classified and shown, but not staged, because demand intake (PMO-02) is not built yet.
 *
 * Scoring (R5-17): per column, the best matching word of a rule counts — an exact header word is 3, a header that contains a word is 2.
 * A table scores the same for two kinds is the earlier kind in INBOX_TIE_BREAK (site, contractor, user, demand, project) (R5-18 + P5-3).
 * A table below min_score is skipped (below_min_score); a table no rule matches is skipped (no_rule_matched); a table with no name column
 * is skipped (no_name_column); a table with no names is skipped (no_values). The name column is the text column with the most filled values.
 * Names are de-duplicated across the tables of one file before display (per kind, first occurrence wins) (R5-19). A name longer than 200
 * characters cannot be staged (the queue takes 200) and is dropped, counted as skipped_long.
 */

export type InboxKind = 'site' | 'contractor' | 'user' | 'demand' | 'project';
/** The tie-break order: site, then contractor, then user, then demand, then project. */
export const INBOX_TIE_BREAK: InboxKind[] = ['site', 'contractor', 'user', 'demand', 'project'];
export const INBOX_KINDS: InboxKind[] = [...INBOX_TIE_BREAK];

export interface InboxRule {
  kind: InboxKind;
  words: string[];
}
export interface InboxLimits {
  min_score: number;
  max_tables: number;
  max_rows: number;
}

export const INBOX_NAME_MAX = 200;

/**
 * Heading normalisation (R5-20): Arabic letter forms to one form, diacritics and the tatweel out, spaces and punctuation out, so that
 * `اسم الموقع`, `اسم_الموقع` and `اسمالموقع` are the same word. Mirrors alias_norm for headings; the database stays the authority for names.
 */
export const normHeading = (h: string): string =>
  h
    .trim()
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[ـً-ْٰ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Name normalisation for de-duplication only: the same letter and diacritic rules, but words stay apart (one space), as alias_norm does.
 * The queue re-normalises with alias_norm itself when it stages, so this never changes what is stored.
 */
export const normName = (n: string): string =>
  n
    .trim()
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[ـً-ْٰ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const scoreKind = (table: FreeTable, rule: InboxRule): number => {
  let s = 0;
  for (const c of table.columns) {
    const h = normHeading(c.header);
    if (!h) continue;
    let best = 0;
    for (const w of rule.words) {
      const nw = normHeading(w);
      if (!nw) continue;
      if (h === nw) best = Math.max(best, 3);
      else if (h.includes(nw)) best = Math.max(best, 2);
    }
    s += best;
  }
  return s;
};

export type InboxSkipReason = 'no_rule_matched' | 'below_min_score' | 'no_name_column' | 'no_values';
export interface InboxTablePlan {
  sheet: string;
  title: string | null;
  header_row: number;
  name_column: string | null;
  kind: InboxKind | null;
  score: number;
  scores: Partial<Record<InboxKind, number>>;
  skip_reason: InboxSkipReason | null;
  names: string[];
  duplicates: number;
  skipped_long: number;
  /** True when the names of this table go into the review queue on store (site, contractor or user with names). */
  staged: boolean;
  note: string | null;
}
export interface InboxPlan {
  file_name: string;
  enabled: boolean;
  tables: InboxTablePlan[];
  totals: { tables: number; planned: number; skipped: number; names: number };
}

/** Classifies every table of a file against the inbox rules. The tables are taken in order; the limits are already applied by the reader. */
export function classifyInbox(fileName: string, tables: FreeTable[], rules: InboxRule[], limits: InboxLimits, enabled: boolean): InboxPlan {
  const seen = new Map<InboxKind, Set<string>>();
  const out: InboxTablePlan[] = [];
  for (const table of tables) {
    const scores = {} as Partial<Record<InboxKind, number>>;
    for (const rule of rules) {
      const s = scoreKind(table, rule);
      if (s > 0) scores[rule.kind] = s;
    }
    const best = INBOX_TIE_BREAK.map((k) => [k, scores[k] ?? 0] as const)
      .sort((a, b) => b[1] - a[1] || INBOX_TIE_BREAK.indexOf(a[0]) - INBOX_TIE_BREAK.indexOf(b[0]))[0]!;
    const kind = best[1] > 0 ? best[0] : null;
    const base: InboxTablePlan = {
      sheet: table.sheet, title: table.title, header_row: table.header_row, name_column: null,
      kind, score: best[1], scores, skip_reason: null, names: [], duplicates: 0, skipped_long: 0, staged: false, note: null,
    };
    if (!kind) { out.push({ ...base, skip_reason: 'no_rule_matched' }); continue; }
    if (best[1] < limits.min_score) { out.push({ ...base, skip_reason: 'below_min_score' }); continue; }
    const text = table.columns.filter((c) => c.type === 'text');
    const pool = text.length ? text : table.columns.filter((c) => c.type === 'mixed');
    const nameCol = pool.reduce((a, b) => (b.filled > a.filled ? b : a), pool[0]);
    if (!nameCol) { out.push({ ...base, skip_reason: 'no_name_column' }); continue; }
    base.name_column = nameCol.header;
    const keys = seen.get(kind) ?? new Set<string>();
    seen.set(kind, keys);
    for (const row of table.rows) {
      const v = row.values[nameCol.key];
      if (typeof v !== 'string') continue;
      const name = v.trim();
      if (!name) continue;
      if (name.length > INBOX_NAME_MAX) { base.skipped_long++; continue; }
      const nk = normName(name);
      if (keys.has(nk)) { base.duplicates++; continue; }
      keys.add(nk);
      base.names.push(name);
    }
    if (!base.names.length) { out.push({ ...base, skip_reason: 'no_values' }); continue; }
    if (kind === 'demand' || kind === 'project') {
      base.note = 'Demand intake is not built yet (PMO-02): these names are shown here and staged when it lands.';
    } else {
      base.staged = true;
    }
    out.push(base);
  }
  return {
    file_name: fileName,
    enabled,
    tables: out,
    totals: {
      tables: out.length,
      planned: out.filter((t) => t.staged).length,
      skipped: out.filter((t) => t.skip_reason !== null || !t.staged).length,
      names: out.reduce((n, t) => n + t.names.length, 0),
    },
  };
}
