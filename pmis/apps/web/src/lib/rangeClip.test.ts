import { describe, expect, it } from 'vitest';
import { parseTsv, rectCells, toTsv } from './rangeClip';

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
});

describe('rectangle cells (G3-1)', () => {
  it('lists a rectangle in reading order', () => {
    expect(rectCells(0, 1, 2, 3)).toEqual([
      { r: 0, c: 2 }, { r: 0, c: 3 }, { r: 1, c: 2 }, { r: 1, c: 3 },
    ]);
  });
  it('a single cell is a rectangle of one', () => {
    expect(rectCells(4, 4, 1, 1)).toEqual([{ r: 4, c: 1 }]);
  });
});
