import { describe, expect, it } from 'vitest';
import { computeCpm, dayToOrdinal, isWorkingDay, ordinalToDay, topoOrder, whatIfDelay, type CpmTask } from './cpm';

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

describe('dependency types, lag, baseline variance and what-if (GAP2-03 extras, N-057)', () => {
  const row = (r: ReturnType<typeof computeCpm>, id: string) => { if (!r.ok) throw new Error('cycle'); return r.rows[id]!; };
  it('SS: the successor starts with the predecessor, FF: both finish together, SF: the successor finishes when the predecessor starts', () => {
    const ss = computeCpm([{ id: 'A', duration: 4, preds: [] }, { id: 'B', duration: 2, preds: [{ id: 'A', type: 'SS', lag: 1 }] }]);
    expect(row(ss, 'B').es).toBe(1);
    const ff = computeCpm([{ id: 'A', duration: 5, preds: [] }, { id: 'B', duration: 2, preds: [{ id: 'A', type: 'FF' }] }]);
    expect(row(ff, 'B').ef).toBe(5);
    expect(row(ff, 'B').es).toBe(3);
    const sf = computeCpm([{ id: 'A', duration: 3, notBefore: 6, preds: [] }, { id: 'B', duration: 2, preds: [{ id: 'A', type: 'SF' }] }]);
    expect(row(sf, 'B').ef).toBe(6);
  });
  it('FS stays the default and a negative lag is a lead', () => {
    const r = computeCpm([{ id: 'A', duration: 3, preds: [] }, { id: 'B', duration: 2, preds: [{ id: 'A', lag: -1 }] }, { id: 'C', duration: 2, preds: [{ id: 'A', type: 'FS', lag: -1 }] }]);
    expect(row(r, 'B').es).toBe(2);
    expect(row(r, 'C').es).toBe(2);
  });
  it('float with an SS link: the predecessor cannot start later than the successor', () => {
    const r = computeCpm([{ id: 'A', duration: 2, preds: [] }, { id: 'B', duration: 6, preds: [{ id: 'A', type: 'SS' }] }]);
    expect(row(r, 'B').totalFloat).toBe(0);
    expect(row(r, 'A').totalFloat).toBe(0);
    expect(row(r, 'A').freeFloat).toBe(0);
    const slack = computeCpm([{ id: 'A', duration: 2, preds: [] }, { id: 'B', duration: 6, preds: [{ id: 'A', type: 'SS', lag: -3 }] }, { id: 'C', duration: 1, preds: [] }]);
    expect(row(slack, 'B').es).toBe(0);
  });
  it('carries the baseline variance of each task that has a baseline finish', () => {
    const r = computeCpm([{ id: 'A', duration: 3, baselineFinish: 2, preds: [] }, { id: 'B', duration: 2, preds: [] }]);
    expect(row(r, 'A').baselineVarianceDays).toBe(1);
    expect(row(r, 'B').baselineVarianceDays).toBeNull();
  });
  it('whatIfDelay: a delay inside the float does not move the finish, beyond it does', () => {
    const tasks: CpmTask[] = [{ id: 'A', duration: 3, preds: [] }, { id: 'B', duration: 2, preds: [{ id: 'A' }] }, { id: 'C', duration: 4, preds: [{ id: 'A' }] }];
    expect(whatIfDelay(tasks, 'B', 2)!.finishShift).toBe(0);
    const w = whatIfDelay(tasks, 'B', 3)!;
    expect(w.finishShift).toBe(1);
    expect(w.newlyCritical).toContain('B');
    expect(whatIfDelay(tasks, 'ZZ', 1)).toBeNull();
  });
  it('working calendar: weekend days and holidays are skipped', () => {
    const start = Math.floor(Date.parse('2026-01-01T00:00:00Z') / 86_400_000); // a Thursday
    const cal = { weekendDays: [5, 6], holidays: [start + 4] }; // Monday 2026-01-05 is a holiday
    expect(isWorkingDay(start + 1, cal)).toBe(false);
    expect(ordinalToDay(start, 0, cal)).toBe(start);
    expect(ordinalToDay(start, 1, cal)).toBe(start + 3);
    expect(ordinalToDay(start, 2, cal)).toBe(start + 5);
    expect(dayToOrdinal(start, start + 5, cal)).toBe(2);
  });
});
