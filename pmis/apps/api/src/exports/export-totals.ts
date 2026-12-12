/**
 * C3-4: the totals block at the end of an exported view (Excel), the same five functions as the
 * grid totals row and the selection status bar. The block declares its scope in the file itself:
 * the totals cover the exported filtered rows, the rows above them in the same sheet, and only
 * the columns the caller may read (the sheet only ever writes permitted columns, so a column
 * without a view right contributes nothing). A full or partial Master export never carries the
 * block: that file is read back as data.
 */
export const EXPORT_TOTAL_FNS = ['sum', 'avg', 'count', 'min', 'max'] as const;
export type ExportTotalFn = (typeof EXPORT_TOTAL_FNS)[number];

export const EXPORT_TOTALS_SCOPE = 'Totals (over the exported filtered rows)';
const FN_LABEL: Record<ExportTotalFn, string> = { sum: 'Sum', avg: 'Average', count: 'Count', min: 'Min', max: 'Max' };

/** Running totals per sheet column, fed with exactly the values written to the sheet. */
export class ExportTotals {
  private readonly values: number[][];
  private readonly width: number;

  constructor(width: number) {
    this.width = width;
    this.values = Array.from({ length: width }, () => []);
  }

  /** One written row: only finite numbers are totalled; text, dates and empty cells are skipped. */
  add(row: readonly unknown[]): void {
    for (let i = 0; i < this.width; i++) {
      const v = row[i];
      if (typeof v === 'number' && Number.isFinite(v)) this.values[i]!.push(v);
    }
  }

  /** True when at least one column holds a number worth totalling. */
  get any(): boolean {
    return this.values.some((v) => v.length > 0);
  }

  private figure(col: number, fn: ExportTotalFn): number | null {
    const v = this.values[col]!;
    if (fn === 'count') return v.length ? v.length : null;
    if (!v.length) return null;
    const sum = v.reduce((a, b) => a + b, 0);
    switch (fn) {
      case 'sum': return sum;
      case 'avg': return sum / v.length;
      case 'min': return Math.min(...v);
      default: return Math.max(...v);
    }
  }

  /**
   * The block rows: the scope line, then one row per function. The label sits in the first
   * column and every figure under its own column; a column with no numbers stays empty, so a
   * text column never shows a meaningless average. The first column's own figure, if it is
   * numeric, is written in the scope line's row label cell only when it would otherwise be
   * lost: it is not, because the label column is the identity column of the sheet.
   */
  block(): (string | number | null)[][] {
    if (!this.any) return [];
    const rows: (string | number | null)[][] = [[EXPORT_TOTALS_SCOPE, ...Array.from({ length: this.width - 1 }, () => null)]];
    for (const fn of EXPORT_TOTAL_FNS) {
      rows.push([FN_LABEL[fn], ...Array.from({ length: this.width - 1 }, (_, i) => this.figure(i + 1, fn))]);
    }
    return rows;
  }
}
