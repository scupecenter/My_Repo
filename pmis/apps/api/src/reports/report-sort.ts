/**
 * Sort the rows of a run by one column (0.15.1742). Numbers sort as numbers, everything else as text with the numeric collation of the locale, empty values
 * come last in both directions. The sort is stable.
 * Groups, totals and the chart are not affected: they do not depend on the row order. A column the report does not have is a validation error.
 */
export function sortRunRows<T extends { columns: { code: string; kind: string }[]; rows: Record<string, unknown>[] }>(run: T, by: string | undefined, dir: 'asc' | 'desc' | undefined): T | null {
  if (!by) return run;
  const col = run.columns.find((c) => c.code === by);
  if (!col) return null;
  const sign = dir === 'desc' ? -1 : 1;
  const empty = (v: unknown) => v === null || v === undefined || v === '';
  const idx = run.rows.map((r, i) => ({ r, i }));
  idx.sort((x, y) => {
    const a = x.r[by];
    const b = y.r[by];
    if (empty(a) && empty(b)) return x.i - y.i;
    if (empty(a)) return 1;
    if (empty(b)) return -1;
    const c = col.kind === 'number' ? Number(a) - Number(b) : String(a).localeCompare(String(b), 'en', { numeric: true });
    return c === 0 ? x.i - y.i : c * sign;
  });
  return { ...run, rows: idx.map((o) => o.r) };
}
