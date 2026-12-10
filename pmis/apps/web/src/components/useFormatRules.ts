import { useEffect, useMemo } from 'react';
import { cellRule, rowRule, TONE_STYLE, type FormatRule, type RuleKind } from '@/lib/condFormat';
import { ruleText, type FormatCol } from '@/components/FormatRulesEditor';
import type { TableApi } from '@/components/TableKit';
import { recordTable } from '@/lib/tableCatalogue';

/**
 * Conditional formatting for a table that draws its own rows (R3-40): the person's rules of the table (kept with the column prefs), the columns a rule can look at
 * (for the Layout panel) and the rule a row or a cell meets. Display only; no rule means no change. `valueOf` gives the value and the shown text of a column of a row.
 */
export type FormatApi<T> = {
  formatCols: FormatCol[];
  /** the rule a whole row meets, if any */
  rowRule: (r: T) => FormatRule | undefined;
  /** the rule a cell meets, if any */
  cellRule: (r: T, col: string) => FormatRule | undefined;
  /** the text of a rule, for a tooltip */
  text: (rule: FormatRule, t: (k: string, o?: Record<string, unknown>) => string) => string;
  style: (rule: FormatRule | undefined, cell: boolean) => Record<string, string> | undefined;
};

export function useFormatRules<T>(tbl: TableApi, cols: { id: string; label: string; kind?: RuleKind }[], valueOf: (r: T, col: string) => { v: unknown; shown?: string }): FormatApi<T> {
  const formatCols: FormatCol[] = useMemo(() => cols.map((c) => ({ id: c.id, label: c.label, kind: c.kind ?? 'text' })), [cols]);
  useEffect(() => recordTable(tbl.screen, formatCols), [tbl.screen, formatCols]);
  const live = tbl.rules?.filter((r) => formatCols.some((c) => c.id === r.col));
  const now = useMemo(() => new Date(), []);
  return {
    formatCols,
    rowRule: (r) => (live?.length ? rowRule(live, (col) => valueOf(r, col), now) : undefined),
    cellRule: (r, col) => { if (!live?.length) return undefined; const x = valueOf(r, col); return cellRule(live, col, x.v, now, x.shown); },
    text: (rule, t) => t(tbl.rulesAreDefault ? 'fmt.rule_hint_default' : 'fmt.rule_hint', { rule: ruleText(rule, formatCols, t) }),
    style: (rule, cell) => (rule ? { ...TONE_STYLE[rule.tone], ...(cell ? { borderInlineStart: '3px solid currentColor' } : {}) } : undefined),
  };
}
