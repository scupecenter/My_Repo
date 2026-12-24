import { describe, expect, it } from 'vitest';
import { buildGantt, pos, whatIf } from './gantt';

const n = (code: string, state: string, b?: string, p?: string, a?: string) => ({ code, kind: 'milestone', name_en: code, state, baseline_date: b, planned_date: p, actual_date: a }) as never;

describe('buildGantt', () => {
  it('spans the dates, skips n/a and undated stages', () => {
    const m = buildGantt([n('A', 'done', '2026-01-01', undefined, '2026-01-11'), n('B', 'na', '2026-05-01'), n('C', 'planned'), n('D', 'planned', undefined, '2026-01-21')])!;
    expect(m.rows.map((r) => r.code)).toEqual(['A', 'D']);
    expect(pos(m, m.min)).toBe(0);
    expect(pos(m, m.max)).toBe(100);
    expect(Math.round(pos(m, m.min + 10))).toBe(50);
  });
  it('is null with no dates', () => {
    expect(buildGantt([n('C', 'planned')])).toBeNull();
    expect(buildGantt(undefined)).toBeNull();
  });
});

describe('buildGantt dependencies and today', () => {
  it('joins each dated row to the one before it and flags a row dated earlier', () => {
    const m = buildGantt([n('A', 'done', undefined, undefined, '2026-02-10'), n('B', 'planned', undefined, '2026-03-01'), n('C', 'planned', undefined, '2026-02-20')])!;
    expect(m.deps.map((d) => [d.from, d.to, d.conflict])).toEqual([['A', 'B', false], ['B', 'C', true]]);
  });
  it('skips a dependency across an undated stage and keeps order of the dated ones', () => {
    const m = buildGantt([n('A', 'done', undefined, undefined, '2026-02-10'), n('B', 'planned'), n('C', 'planned', undefined, '2026-03-01')])!;
    expect(m.deps.map((d) => [d.from, d.to])).toEqual([['A', 'C']]);
  });
  it('puts today on the span and widens it when today is outside', () => {
    const m = buildGantt([n('A', 'done', undefined, undefined, '2026-02-10'), n('B', 'planned', undefined, '2026-02-20')], '2026-03-02')!;
    expect(m.today).not.toBeNull();
    expect(m.max).toBe(m.today);
    expect(pos(m, m.today!)).toBe(100);
    expect(buildGantt([n('A', 'done', undefined, undefined, '2026-02-10')])!.today).toBeNull();
  });
});

describe('critical path', () => {
  const rows = [
    n('A', 'done', '2026-01-01', undefined, '2026-01-05'),
    n('B', 'late', '2026-01-10', '2026-01-25'),
    n('C', 'planned', '2026-01-20', '2026-02-01'),
    n('D', 'planned', '2026-02-10', '2026-02-12'),
  ];
  it('is every open dated stage, the finish and its variance against the last baseline', () => {
    const c = buildGantt(rows)!.critical;
    expect(c.codes).toEqual(['B', 'C', 'D']);
    expect(c.finish).toBe(buildGantt(rows)!.max);
    expect(c.varianceDays).toBe(2);
  });
  it('names the stage that added the most delay', () => {
    const c = buildGantt(rows)!.critical;
    expect(c.added).toEqual({ B: 11, C: -3, D: -10 });
    expect(c.driver).toBe('B');
  });
  it('has no driver and no stages when everything is done, and no variance without baselines', () => {
    const c = buildGantt([n('A', 'done', undefined, undefined, '2026-01-05')])!.critical;
    expect(c.codes).toEqual([]);
    expect(c.driver).toBeNull();
    expect(c.varianceDays).toBeNull();
  });
});


describe('what if', () => {
  const m = buildGantt([
    n('A', 'done', '2026-01-01', undefined, '2026-01-05'),
    n('B', 'planned', '2026-01-10', '2026-01-25'),
    n('C', 'planned', '2026-01-20', '2026-02-01'),
    n('D', 'planned', '2026-02-10', '2026-02-12'),
  ])!;
  it('moves the stage and the open stages after it by the same days and shifts the finish', () => {
    const w = whatIf(m, 'B', 7)!;
    expect(Object.keys(w.moved)).toEqual(['B', 'C', 'D']);
    expect(w.finishShift).toBe(7);
    expect(w.varianceDays).toBe(9);
    expect(w.conflicts).toEqual([]);
  });
  it('pulls the finish earlier with a negative move', () => {
    expect(whatIf(m, 'C', -5)!.finishShift).toBe(-5);
  });
  it('a stage already done cannot be moved, and a done stage after the chosen one stops the push', () => {
    expect(whatIf(m, 'A', 3)).toBeNull();
    const m2 = buildGantt([n('B', 'planned', undefined, '2026-01-25'), n('C', 'done', undefined, undefined, '2026-02-01'), n('D', 'planned', undefined, '2026-02-12')])!;
    expect(Object.keys(whatIf(m2, 'B', 4)!.moved)).toEqual(['B']);
  });
  it('flags a new order conflict when a stage is moved past the one after a finished stage', () => {
    const m3 = buildGantt([n('B', 'planned', undefined, '2026-01-25'), n('C', 'done', undefined, undefined, '2026-02-01')])!;
    expect(whatIf(m3, 'B', 10)!.conflicts).toEqual(['C']);
  });
});


describe('stageFloats (GAP2-03)', () => {
  const late = () => buildGantt([n('A', 'done', '2026-01-01', undefined, '2026-01-11'), n('B', 'planned', '2026-01-21', '2026-01-31'), n('C', 'planned', '2026-02-10', '2026-02-20')])!;
  it('gives negative float to open stages when the plan runs past the baseline finish', async () => {
    const { stageFloats } = await import('./gantt');
    const f = stageFloats(late())!;
    expect(f.A).toBeUndefined();
    expect(f.B!.totalFloat).toBe(-10);
    expect(f.C!.totalFloat).toBe(-10);
    expect(f.C!.state).toBe('critical');
  });
  it('marks near critical and ok by the near_days setting, and shifts with the deadline offset', async () => {
    const { stageFloats, CPM_DEFAULTS } = await import('./gantt');
    const m = buildGantt([n('A', 'done', '2026-01-01', undefined, '2026-01-11'), n('B', 'planned', '2026-01-21', '2026-01-26'), n('C', 'planned', '2026-02-10', '2026-02-05')])!;
    expect(stageFloats(m)!.C).toMatchObject({ totalFloat: 5, state: 'near' });
    expect(stageFloats(m, { ...CPM_DEFAULTS, near_days: 2 })!.C!.state).toBe('ok');
    expect(stageFloats(m, { ...CPM_DEFAULTS, deadline_offset_days: -5 })!.C).toMatchObject({ totalFloat: 0, state: 'critical' });
  });
  it('shows no float against the site own finish, and nothing when switched off', async () => {
    const { stageFloats, CPM_DEFAULTS } = await import('./gantt');
    expect(stageFloats(late(), { ...CPM_DEFAULTS, deadline: 'none' })!.C!.totalFloat).toBe(0);
    expect(stageFloats(late(), { ...CPM_DEFAULTS, enabled: false })).toBeNull();
  });
});

describe('what-if scenarios (item 80)', () => {
  const m = buildGantt([
    n('A', 'done', '2026-01-01', undefined, '2026-01-05'),
    n('B', 'planned', '2026-01-10', '2026-01-25'),
    n('C', 'planned', '2026-01-20', '2026-02-01'),
    n('D', 'planned', '2026-02-10', '2026-02-12'),
  ])!;
  it('applies several moves in order on one picture and never changes the model', async () => {
    const { whatIfScenario } = await import('./gantt');
    const before = JSON.stringify(m.rows.map((r) => [r.code, r.planned]));
    const sc = whatIfScenario(m, [{ code: 'B', delta: 7 }, { code: 'D', delta: -3 }])!;
    expect(sc.applied).toEqual([{ code: 'B', delta: 7 }, { code: 'D', delta: -3 }]);
    expect(sc.finishShift).toBe(4);
    expect(JSON.stringify(m.rows.map((r) => [r.code, r.planned]))).toBe(before);
  });
  it('clamps a move to the settings limit and rejects done stages and moves over max_moves', async () => {
    const { whatIfScenario, WHATIF_DEFAULTS } = await import('./gantt');
    const sc = whatIfScenario(m, [{ code: 'B', delta: 9999 }, { code: 'A', delta: 5 }, { code: 'C', delta: 1 }],
      { ...WHATIF_DEFAULTS, max_delta_days: 10, max_moves: 1 })!;
    expect(sc.applied).toEqual([{ code: 'B', delta: 10 }]);
    expect(sc.rejected.map((x) => x.code)).toEqual(['A', 'C']);
  });
  it('is null while disabled or with no applicable move', async () => {
    const { whatIfScenario, WHATIF_DEFAULTS } = await import('./gantt');
    expect(whatIfScenario(m, [{ code: 'B', delta: 7 }], { ...WHATIF_DEFAULTS, enabled: false })).toBeNull();
    expect(whatIfScenario(m, [{ code: 'A', delta: 7 }])).toBeNull();
    expect(whatIfScenario(m, [])).toBeNull();
  });
  it('compares two scenarios and recomputes float under a scenario', async () => {
    const { whatIfScenario, compareScenarios, scenarioFloats } = await import('./gantt');
    const a = whatIfScenario(m, [{ code: 'B', delta: 7 }])!;
    const b = whatIfScenario(m, [{ code: 'B', delta: 14 }])!;
    const cmp = compareScenarios(a, b);
    expect(cmp.finishDelta).toBe(7);
    expect(cmp.shiftDelta).toBe(7);
    expect(cmp.conflictDelta).toBe(0);
    const fl = scenarioFloats(m, b)!;
    expect(fl.D!.state).toBe('critical');
  });
});
