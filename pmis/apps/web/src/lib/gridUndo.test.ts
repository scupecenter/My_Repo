import { describe, expect, it, vi } from 'vitest';
import { BatchCollector, GridUndoStack } from './gridUndo';

describe('GridUndoStack', () => {
  it('undoes and redoes in order, a new edit clears redo', () => {
    const s = new GridUndoStack<string>();
    expect(s.canUndo).toBe(false);
    s.record({ undo: ['a0'], redo: ['a1'] });
    s.record({ undo: ['b0'], redo: ['b1'] });
    expect(s.canUndo).toBe(true);
    expect(s.nextUndo()).toEqual(['b0']);
    expect(s.nextUndo()).toEqual(['a0']);
    expect(s.canRedo).toBe(true);
    expect(s.nextRedo()).toEqual(['a1']);
    expect(s.nextRedo()).toEqual(['b1']);
    expect(s.canUndo).toBe(true);
    s.record({ undo: ['c0'], redo: ['c1'] });
    expect(s.canRedo).toBe(false);
    expect(s.nextRedo()).toBeNull();
  });

  it('keeps one paste as one entry and puts a failed undo back', () => {
    const s = new GridUndoStack<number>();
    s.record({ undo: [1, 2, 3], redo: [4, 5, 6] });
    expect(s.nextUndo()).toEqual([1, 2, 3]);
    s.restoreUndo([1, 2, 3]);
    expect(s.canUndo).toBe(true);
    expect(s.nextUndo()).toEqual([1, 2, 3]);
    expect(s.nextRedo()).toEqual([4, 5, 6]);
  });

  it('ignores an empty entry', () => {
    const s = new GridUndoStack<number>();
    s.record({ undo: [], redo: [1] });
    expect(s.canUndo).toBe(false);
  });
});

describe('BatchCollector', () => {
  it('flushes single edits at once and groups a batch', () => {
    vi.useFakeTimers();
    const out: [string | undefined, number[]][] = [];
    const c = new BatchCollector<number>((b, keys) => out.push([b, keys]));
    c.add(undefined, 1);
    expect(out).toEqual([[undefined, [1]]]);
    c.add('p1', 2);
    c.add('p1', 3);
    c.add('p2', 9);
    vi.advanceTimersByTime(200);
    expect(out).toContainEqual(['p1', [2, 3]]);
    expect(out).toContainEqual(['p2', [9]]);
    vi.useRealTimers();
  });
});
