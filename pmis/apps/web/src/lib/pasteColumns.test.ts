import { describe, expect, it } from 'vitest';
import { columnNames, firstColumnNames, splitPastedColumns } from './pasteColumns';

/** C5-16 (0.15.10563): a pasted multi-column table is reduced to one column before the parser sees it. */
describe('splitPastedColumns', () => {
  it('leaves a single-column list unchanged', () => {
    expect(splitPastedColumns('Alpha\nBeta\nGamma')).toEqual({ text: 'Alpha\nBeta\nGamma', columns: 1, column: 0, multi: false, dropped: 0 });
    expect(splitPastedColumns('')).toEqual({ text: '', columns: 1, column: 0, multi: false, dropped: 1 });
  });
  it('takes the first column of a tab-separated table and reports how many columns it found', () => {
    const r = splitPastedColumns('Name\tRole\tSite\nAlpha\tPM\tS1\nBeta\tEng\tS2');
    expect(r).toEqual({ text: 'Name\nAlpha\nBeta', columns: 3, column: 0, multi: true, dropped: 0 });
    expect(firstColumnNames('Name\tRole\nAlpha\tPM')).toEqual({ text: 'Name\nAlpha', columns: 2 });
  });
  it('lets the preview pick another column, and drops rows with no value in it', () => {
    const r = columnNames('Name\tRole\tSite\nAlpha\tPM\tS1\nBeta\tEng', 2);
    expect(r.text).toBe('Site\nS1');
    expect(r.columns).toBe(3);
    expect(r.dropped).toBe(1);
    expect(columnNames('Solo\nA\tB', 1)).toEqual({ text: 'B', columns: 2, column: 1, multi: true, dropped: 1 });
  });
});
