import { describe, expect, it } from 'vitest';
import { criticalPath } from './criticalPath';

const n = (code: string, start: string | null, end: string | null) => ({ code, start, end });

describe('criticalPath', () => {
  it('a chain is all critical with zero slack', () => {
    const r = criticalPath([n('A', '2026-12-01', '2026-12-05'), n('B', '2026-12-05', '2026-12-10'), n('C', '2026-12-10', '2026-12-12')],
      [{ from: 'A', to: 'B' }, { from: 'B', to: 'C' }]);
    expect(r.criticalCodes).toEqual(['A', 'B', 'C']);
    expect(r.projectEnd).toBe(r.tasks.C!.end);
    expect(r.conflicts).toEqual([]);
  });
  it('a shorter parallel branch has slack equal to the gap', () => {
    const r = criticalPath([n('A', '2026-12-01', '2026-12-04'), n('B', '2026-12-04', '2026-12-10'), n('X', '2026-12-04', '2026-12-06'), n('C', '2026-12-10', '2026-12-12')],
      [{ from: 'A', to: 'B' }, { from: 'A', to: 'X' }, { from: 'B', to: 'C' }, { from: 'X', to: 'C' }]);
    expect(r.tasks.X!.slack).toBe(4);
    expect(r.tasks.X!.critical).toBe(false);
    expect(r.criticalCodes).toEqual(['A', 'B', 'C']);
  });
  it('ties are all critical', () => {
    const r = criticalPath([n('A', '2026-12-01', '2026-12-03'), n('B', '2026-12-03', '2026-12-06'), n('X', '2026-12-03', '2026-12-06')],
      [{ from: 'A', to: 'B' }, { from: 'A', to: 'X' }]);
    expect(r.criticalCodes.sort()).toEqual(['A', 'B', 'X']);
  });
  it('a successor dated before its predecessor ends is a conflict and is left out of the slack', () => {
    const r = criticalPath([n('A', '2026-12-01', '2026-12-10'), n('B', '2026-12-05', '2026-12-12')], [{ from: 'A', to: 'B' }]);
    expect(r.conflicts).toEqual([{ from: 'A', to: 'B' }]);
    expect(r.tasks.B!.critical).toBe(true);
  });
  it('a start missing is taken from the predecessors, an end missing drops the task', () => {
    const r = criticalPath([n('A', '2026-12-01', '2026-12-04'), n('B', null, '2026-12-08'), n('D', null, null)], [{ from: 'A', to: 'B' }, { from: 'B', to: 'D' }]);
    expect(r.tasks.B!.start).toBe(r.tasks.A!.end);
    expect(r.tasks.D).toBeUndefined();
    expect(r.criticalCodes).toEqual(['A', 'B']);
  });
  it('a cycle returns no path instead of looping', () => {
    const r = criticalPath([n('A', null, '2026-12-04'), n('B', null, '2026-12-08')], [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }]);
    expect(r.hasCycle).toBe(true);
    expect(r.criticalCodes).toEqual([]);
  });
  it('no tasks is empty', () => {
    const r = criticalPath([], []);
    expect(r.projectEnd).toBeNull();
  });
});
