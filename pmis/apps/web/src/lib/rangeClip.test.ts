import { describe, expect, it } from 'vitest';
import { copyRangeText, fillDownRange, inRangeRect, parseTsv, pasteRangeCells, rangeRect, toTsv } from './rangeClip';

describe('range clipboard text (N-054)', () => {
  it('writes tabs between cells and a line per row', () => {
    expect(toTsv([['a', 'b'], ['c', 'd']])).toBe('a\tb\nc\td');
  });
  it('quotes a value with a tab, a line break or a quote, and reads it back', () => {
    const rows = [['x\ty', 'say "hi"'], ['two\nlines', '']];
    expect(parseTsv(toTsv(rows))).toEqual(rows);
  });
  it('reads Excel text: CRLF rows and one trailing line break', () => {
    expect(parseTsv('1\t2\r\n3\t4\r\n')).toEqual([['1', '2'], ['3', '4']]);
  });
  it('keeps empty cells and a single value', () => {
    expect(parseTsv('a\t\tc')).toEqual([['a', '', 'c']]);
    expect(parseTsv('only')).toEqual([['only']]);
    expect(parseTsv('')).toEqual([]);
  });
  it('normalises a selection rectangle and tests cells against it', () => {
    const rect = rangeRect({ a: { r: 3, c: 2 }, b: { r: 1, c: 4 } });
    expect(rect).toEqual({ r0: 1, r1: 3, c0: 2, c1: 4 });
    expect(inRangeRect(rect, 2, 3)).toBe(true);
    expect(inRangeRect(rect, 0, 3)).toBe(false);
    expect(rangeRect(null)).toBeNull();
    expect(inRangeRect(null, 0, 0)).toBe(false);
  });
  it('copies, pastes and fills a range through the cell callbacks', () => {
    const rect = { r0: 0, r1: 1, c0: 0, c1: 1 };
    const cells = [['a', 'b'], ['c', 'd']];
    expect(copyRangeText(rect, (r, c) => cells[r]![c]!)).toBe('a\tb\nc\td');
    const written: string[] = [];
    const write = (r: number, c: number, text: string) => { if (text === 'x') return false; written.push(`${r},${c}=${text}`); return true; };
    expect(pasteRangeCells(rect, [['x', 'y']], 2, 2, write)).toEqual({ done: 1, skipped: 1, rows: 1, cols: 2, single: false });
    expect(pasteRangeCells(rect, [['z']], 2, 2, write)).toEqual({ done: 4, skipped: 0, rows: 2, cols: 2, single: true });
    expect(fillDownRange(rect, (r, c) => cells[r]![c]!, write)).toEqual({ done: 2, skipped: 0 });
    expect(written).toContain('0,1=y');
  });
});
