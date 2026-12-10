import { describe, expect, it } from 'vitest';
import { formatClipboard, parseClipboard, pastePlan } from './gridClipboard';

describe('grid clipboard', () => {
  it('reads spreadsheet text: tabs, line breaks, a trailing break, quotes', () => {
    expect(parseClipboard('a\tb\r\nc\td\r\n')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(parseClipboard('one')).toEqual([['one']]);
    expect(parseClipboard('"x\ty"\t"he said ""hi"""\n"two\nlines"')).toEqual([['x\ty', 'he said "hi"'], ['two\nlines']]);
    expect(parseClipboard('a\t\tb')).toEqual([['a', '', 'b']]);
    expect(parseClipboard('')).toEqual([]);
  });
  it('writes it back the same way', () => {
    const cells = [['a', 'x\ty'], ['he said "hi"', '']];
    expect(parseClipboard(formatClipboard(cells))).toEqual(cells);
  });
  it('plans the targets: from the top-left, one value fills the selection, never more than the cap', () => {
    expect(pastePlan([['a', 'b'], ['c']], 1, 1)).toEqual([{ dr: 0, dc: 0, text: 'a' }, { dr: 0, dc: 1, text: 'b' }, { dr: 1, dc: 0, text: 'c' }]);
    expect(pastePlan([['z']], 2, 2).map((p) => `${p.dr}${p.dc}${p.text}`)).toEqual(['00z', '01z', '10z', '11z']);
    expect(pastePlan([['z']], 100, 100, 5)).toHaveLength(5);
  });
});
