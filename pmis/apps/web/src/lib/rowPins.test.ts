import { beforeEach, describe, expect, it } from 'vitest';
import { getRowPins, pinnedFirst, toggleRowPin } from './rowPins';

// PIN-7: pinned tasks/sites stay on top; the pins live in this browser only.
beforeEach(() => localStorage.clear());

describe('rowPins', () => {
  it('pins and unpins a code, kept in local storage', () => {
    expect(getRowPins('my-work')).toEqual([]);
    toggleRowPin('my-work', 't1');
    toggleRowPin('my-work', 't2');
    expect(getRowPins('my-work')).toEqual(['t1', 't2']);
    toggleRowPin('my-work', 't1');
    expect(getRowPins('my-work')).toEqual(['t2']);
  });

  it('keeps the pins of one screen apart from another screen', () => {
    toggleRowPin('my-work', 't1');
    toggleRowPin('daily-plan', 's1');
    expect(getRowPins('my-work')).toEqual(['t1']);
    expect(getRowPins('daily-plan')).toEqual(['s1']);
  });

  it('orders pinned rows first, each group in its current order', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
    expect(pinnedFirst(rows, (r) => r.id, new Set(['c', 'a'])).map((r) => r.id)).toEqual(['a', 'c', 'b', 'd']);
    expect(pinnedFirst(rows, (r) => r.id, new Set()).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});
