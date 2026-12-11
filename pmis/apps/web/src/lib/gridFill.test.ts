import { describe, expect, it } from 'vitest';
import { nextInSequence, planCut, planFillDown, planFillSelection, sequenceStep } from './gridFill';

/** C3-6: fill-down, fill-selection and cut planning — values only; the caller writes through the one-record PATCH path. */
describe('gridFill', () => {
  it('fill-down repeats the top value and never writes the top row', () => {
    const plan = planFillDown([['A', '1'], ['B', '2'], ['C', '3']], [{ type: 'text' }, { type: 'number' }]);
    expect(plan.cells).toEqual([
      { r: 1, c: 0, value: 'A' },
      { r: 2, c: 0, value: 'A' },
    ]);
    // the number column forms a sequence 1, 2, so the third cell takes 3 — which it already holds
    expect(plan.refused).toEqual([]);
  });

  it('fill-down continues a number sequence and a date sequence', () => {
    expect(sequenceStep('1', '3', 'number')).toEqual({ step: 2, unit: 'number' });
    expect(sequenceStep('2026-01-05', '2026-01-12', 'date')).toEqual({ step: 7, unit: 'day' });
    expect(sequenceStep('5', '5', 'number')).toBeNull();
    expect(sequenceStep('A', 'B', 'text')).toBeNull();
    expect(nextInSequence('1', { step: 2, unit: 'number' }, 3)).toBe('7');
    expect(nextInSequence('2026-01-05', { step: 7, unit: 'day' }, 2)).toBe('2026-01-19');
    const plan = planFillDown([['1'], ['3'], ['9']], [{ type: 'number' }]);
    expect(plan.cells).toEqual([{ r: 2, c: 0, value: '5' }]);
  });

  it('fill-down refuses a read-only or locked column and counts every refused cell', () => {
    const plan = planFillDown([['A', 'B'], ['C', 'D']], [{ type: 'text' }, { type: 'text', readOnly: true }]);
    expect(plan.cells).toEqual([{ r: 1, c: 0, value: 'A' }]);
    expect(plan.refused).toEqual([{ r: 1, c: 1, reason: 'not_editable' }]);
  });

  it('fill-selection fills the rectangle with the anchor value and skips the anchor', () => {
    const plan = planFillSelection([['A', 'B'], ['C', 'D']], [{ type: 'text' }, { type: 'text' }]);
    expect(plan.cells).toEqual([
      { r: 0, c: 1, value: 'A' },
      { r: 1, c: 0, value: 'A' },
      { r: 1, c: 1, value: 'A' },
    ]);
  });

  it('cut clears writable cells and refuses required and read-only ones', () => {
    const plan = planCut([['A', 'B', ''], ['C', 'D', 'E']], [{ type: 'text', required: true }, { type: 'text' }, { type: 'text', readOnly: true }]);
    expect(plan.cells).toEqual([
      { r: 0, c: 1, value: null },
      { r: 1, c: 1, value: null },
    ]);
    expect(plan.refused).toEqual([
      { r: 0, c: 0, reason: 'missing_required' },
      { r: 0, c: 2, reason: 'not_editable' },
      { r: 1, c: 0, reason: 'missing_required' },
      { r: 1, c: 2, reason: 'not_editable' },
    ]);
  });
});
