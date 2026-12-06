import { beforeEach, describe, expect, it } from 'vitest';
import { getRowPins, pinnedFirst } from './rowPins';
import { planPinKey, taskPinKey } from './pinKeys';

// PIN-7: pinned tasks/sites stay on top; the pins are the person's own (profile pin list).
beforeEach(() => localStorage.clear());

describe('rowPins', () => {
  it('builds profile pin keys the server accepts, apart from the other pins', () => {
    const id = '0a1b2c3d-1111-2222-3333-444455556666';
    expect(taskPinKey(id)).toBe('task.0a1b2c3d111122223333444455556666');
    expect(planPinKey(id)).toBe('plan.0a1b2c3d111122223333444455556666');
    expect(taskPinKey(id)).toMatch(/^[a-z0-9_.]{1,60}$/);
    expect(planPinKey(id)).toMatch(/^[a-z0-9_.]{1,60}$/);
  });

  it('reads the pins an earlier version kept in this browser (to move them into the profile)', () => {
    expect(getRowPins('my-work')).toEqual([]);
    localStorage.setItem('pmis.rowpins.my-work', JSON.stringify(['t1', 't2']));
    expect(getRowPins('my-work')).toEqual(['t1', 't2']);
    expect(getRowPins('daily-plan')).toEqual([]);
  });

  it('orders pinned rows first, each group in its current order', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
    const some = new Set(['c', 'a']);
    expect(pinnedFirst(rows, (r) => r.id, { has: (c) => some.has(c), size: some.size }).map((r) => r.id)).toEqual(['a', 'c', 'b', 'd']);
    expect(pinnedFirst(rows, (r) => r.id, { has: () => false, size: 0 }).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});
