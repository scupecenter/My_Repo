import { describe, expect, it } from 'vitest';
import { applyBoxOrder, DEFAULT_BOX_ORDER } from '@/lib/myDayBoxes';
import { dragTargetIndex, moveItem } from '@/lib/usePointerReorder';

/** C5-12 (0.15.10551): the pure box-order and drag helpers. */
describe('applyBoxOrder', () => {
  it('applies the saved order to the visible boxes', () => {
    expect(applyBoxOrder(['inbox', 'late'], ['late', 'due_today', 'inbox'])).toEqual(['inbox', 'late', 'due_today']);
  });
  it('an empty saved order is the default order, filtered to the visible boxes', () => {
    expect(applyBoxOrder([], ['inbox', 'late'])).toEqual(['late', 'inbox']);
    expect(applyBoxOrder([], DEFAULT_BOX_ORDER)).toEqual([...DEFAULT_BOX_ORDER]);
  });
  it('drops unknown and duplicate keys, and appends unordered visible boxes in default order', () => {
    expect(applyBoxOrder(['inbox', 'nope', 'inbox', 'late'], ['late', 'due_today', 'inbox'])).toEqual(['inbox', 'late', 'due_today']);
  });
});

describe('dragTargetIndex', () => {
  it('moves past half an item, and clamps at both ends', () => {
    expect(dragTargetIndex(2, 70, 50, 5)).toBe(3);
    expect(dragTargetIndex(2, -80, 50, 5)).toBe(0);
    expect(dragTargetIndex(2, 500, 50, 5)).toBe(4);
    expect(dragTargetIndex(2, 10, 50, 5)).toBe(2);
    expect(dragTargetIndex(0, -100, 50, 5)).toBe(0);
  });
  it('stands still without an item height', () => {
    expect(dragTargetIndex(2, 500, 0, 5)).toBe(2);
  });
});

describe('moveItem', () => {
  it('moves an item and leaves the rest in place', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  });
  it('is a no-op out of range or in place', () => {
    expect(moveItem(['a', 'b'], 0, 0)).toEqual(['a', 'b']);
    expect(moveItem(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
  });
});
