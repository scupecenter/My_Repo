import { describe, expect, it } from 'vitest';
import { computeCpm, topoOrder, type CpmTask } from './cpm';

const diamond: CpmTask[] = [
  { id: 'A', duration: 3, preds: [] },
  { id: 'B', duration: 4, preds: [{ id: 'A' }] },
  { id: 'C', duration: 2, preds: [{ id: 'A' }] },
  { id: 'D', duration: 1, preds: [{ id: 'B' }, { id: 'C' }] },
];

describe('critical path method (GAP2-03)', () => {
  it('finds the longest path and the float of the shorter branch', () => {
    const r = computeCpm(diamond);
    if (!r.ok) throw new Error('cycle');
    expect(r.finish).toBe(8);
    expect(r.path).toEqual(['A', 'B', 'D']);
    expect(r.rows.B!.totalFloat).toBe(0);
    expect(r.rows.C!.totalFloat).toBe(2);
    expect(r.rows.C!.freeFloat).toBe(2);
    expect(r.rows.C!.critical).toBe(false);
    expect(['A', 'B', 'D'].every((id) => r.rows[id]!.critical)).toBe(true);
  });
  it('measures float against a later deadline, and negative float against an earlier one', () => {
    const late = computeCpm(diamond, { deadline: 12 });
    const early = computeCpm(diamond, { deadline: 6 });
    if (!late.ok || !early.ok) throw new Error('cycle');
    expect(late.rows.B!.totalFloat).toBe(4);
    expect(early.rows.B!.totalFloat).toBe(-2);
    expect(early.rows.B!.critical).toBe(true);
  });
  it('applies a lag and a not-before day', () => {
    const r = computeCpm([{ id: 'A', duration: 2, preds: [], notBefore: 10 }, { id: 'B', duration: 1, preds: [{ id: 'A', lag: 3 }] }]);
    if (!r.ok) throw new Error('cycle');
    expect(r.rows.A!.es).toBe(10);
    expect(r.rows.B!.es).toBe(15);
    expect(r.finish).toBe(16);
  });
  it('reports a cycle and ignores a predecessor that is not a task', () => {
    const cyc = topoOrder([{ id: 'A', duration: 1, preds: [{ id: 'B' }] }, { id: 'B', duration: 1, preds: [{ id: 'A' }] }]);
    expect('cycle' in cyc && cyc.cycle).toEqual(['A', 'B']);
    const r = computeCpm([{ id: 'A', duration: 1, preds: [{ id: 'ghost' }] }]);
    expect(r.ok && r.finish).toBe(1);
    expect(computeCpm([]).ok).toBe(true);
  });
  it('is an adapter over the one graph engine: repeated predecessor keeps the largest lag, cycle names downstream tasks', () => {
    const r = computeCpm([{ id: 'A', duration: 2, preds: [] }, { id: 'B', duration: 1, preds: [{ id: 'A', lag: 1 }, { id: 'A', lag: 4 }] }]);
    expect(r.ok && r.rows.B!.es).toBe(6);
    const cyc = topoOrder([
      { id: 'A', duration: 1, preds: [{ id: 'B' }] },
      { id: 'B', duration: 1, preds: [{ id: 'A' }] },
      { id: 'C', duration: 1, preds: [{ id: 'A' }] },
      { id: 'D', duration: 1, preds: [] },
    ]);
    expect('cycle' in cyc && cyc.cycle).toEqual(['A', 'B', 'C']);
  });
});
