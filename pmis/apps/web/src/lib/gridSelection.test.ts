import { describe, expect, it } from 'vitest';
import { cellsInRect, gridCellText, inRect, moveFocus, rectOf, selectionSummary } from './gridSelection';

/** C3-6: the register grid's selection model — rectangle, keyboard moves, summary, clipboard text. */
describe('gridSelection', () => {
  it('rectOf orders the anchor and focus, and cellsInRect lists the rectangle row by row', () => {
    const rect = rectOf({ r: 2, c: 3 }, { r: 0, c: 1 });
    expect(rect).toEqual({ r0: 0, r1: 2, c0: 1, c1: 3 });
    expect(cellsInRect(rect)).toHaveLength(9);
    expect(cellsInRect(rect)[0]).toEqual({ r: 0, c: 1 });
    expect(cellsInRect(rect)[8]).toEqual({ r: 2, c: 3 });
    expect(inRect(rect, 1, 2)).toBe(true);
    expect(inRect(rect, 3, 2)).toBe(false);
    expect(inRect(null, 0, 0)).toBe(false);
  });

  it('moveFocus walks with the arrows and clamps at the edges of the loaded rows', () => {
    const start = { r: 0, c: 0 };
    expect(moveFocus(start, 'ArrowUp', 10, 4, false)).toEqual({ r: 0, c: 0 });
    expect(moveFocus(start, 'ArrowLeft', 10, 4, false)).toEqual({ r: 0, c: 0 });
    expect(moveFocus(start, 'ArrowDown', 10, 4, false)).toEqual({ r: 1, c: 0 });
    expect(moveFocus({ r: 9, c: 3 }, 'ArrowDown', 10, 4, false)).toEqual({ r: 9, c: 3 });
    expect(moveFocus({ r: 9, c: 3 }, 'ArrowRight', 10, 4, false)).toEqual({ r: 9, c: 3 });
    expect(moveFocus({ r: 2, c: 2 }, 'Home', 10, 4, false)).toEqual({ r: 2, c: 0 });
    expect(moveFocus({ r: 2, c: 2 }, 'End', 10, 4, false)).toEqual({ r: 2, c: 3 });
  });

  it('moveFocus swaps left and right in RTL, so the visual direction stays the same', () => {
    expect(moveFocus({ r: 1, c: 1 }, 'ArrowLeft', 10, 4, true)).toEqual({ r: 1, c: 2 });
    expect(moveFocus({ r: 1, c: 1 }, 'ArrowRight', 10, 4, true)).toEqual({ r: 1, c: 0 });
  });

  it('selectionSummary counts the cells, the numbers and their sum', () => {
    expect(selectionSummary([['1', 'a'], ['2.5', ''], ['x', '3']])).toEqual({ cells: 6, numbers: 3, sum: 6.5 });
    expect(selectionSummary([['a', 'b']])).toEqual({ cells: 2, numbers: 0, sum: 0 });
  });

  it('gridCellText writes the stored value; unsupported types copy as empty', () => {
    expect(gridCellText('number', 12.5)).toBe('12.5');
    expect(gridCellText('number', '1,200')).toBe('1200');
    expect(gridCellText('date', '2026-01-05T00:00:00Z')).toBe('2026-01-05');
    expect(gridCellText('yes_no', true)).toBe('yes');
    expect(gridCellText('yes_no', false)).toBe('no');
    expect(gridCellText('list', 'CW')).toBe('CW');
    expect(gridCellText('multi_list', ['a', 'b'])).toBe('a, b');
    expect(gridCellText('text', null)).toBe('');
    expect(gridCellText('user', 'someone')).toBe('');
    expect(gridCellText('file', 'doc.pdf')).toBe('');
    expect(gridCellText(undefined, 'x')).toBe('');
  });
});
