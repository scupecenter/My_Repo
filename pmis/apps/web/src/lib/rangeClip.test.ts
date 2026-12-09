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

describe('rectCells (grid Excel c1)', () => {
  const rows = ['a', 'b', 'c'];
  const text = (r: number, c: number) => `${rows[r]}${c}`;
  it('reads the rectangle row by row through the display text of the screen', () => {
    expect(rectCells(rows, 3, { r0: 0, r1: 1, c0: 1, c1: 2 }, text)).toEqual([['a1', 'a2'], ['b1', 'b2']]);
  });
  it('clamps the rectangle to the loaded rows and the columns', () => {
    expect(rectCells(rows, 2, { r0: 1, r1: 9, c0: 0, c1: 9 }, text)).toEqual([['b0', 'b1'], ['c0', 'c1']]);
  });
});
