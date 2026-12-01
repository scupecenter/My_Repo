import { describe, expect, it } from 'vitest';
import { criticalPath, criticalStages, rollUpStageEdges, taskGraph } from './criticalPath';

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
  it('slack counts working days only: Friday and Saturday are the weekend (item 28)', () => {
    const r = criticalPath([n('A', '2026-12-01', '2026-12-03'), n('B', '2026-12-03', '2026-12-07'), n('X', '2026-12-03', '2026-12-03'), n('C', '2026-12-07', '2026-12-09')],
      [{ from: 'A', to: 'B' }, { from: 'A', to: 'X' }, { from: 'B', to: 'C' }, { from: 'X', to: 'C' }]);
    expect(r.tasks.X!.slack).toBe(2); // the 4 calendar days of the gap hold the Friday and the Saturday
    expect(r.tasks.X!.critical).toBe(false);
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

describe('rollUpStageEdges (item 28)', () => {
  const stageOf = (c: string) => ({ A1: 'ACQ', A2: 'ACQ', C1: 'CIVIL', C2: 'CIVIL', T1: 'TE' } as Record<string, string>)[c] ?? null;
  it('maps task edges to one stage edge per stage pair, keeping first-seen order', () => {
    expect(rollUpStageEdges([{ from: 'A1', to: 'C1' }, { from: 'A2', to: 'C2' }, { from: 'C1', to: 'T1' }, { from: 'C2', to: 'T1' }], stageOf))
      .toEqual([{ from: 'ACQ', to: 'CIVIL' }, { from: 'CIVIL', to: 'TE' }]);
  });
  it('drops same-stage and unknown-task edges', () => {
    expect(rollUpStageEdges([{ from: 'A1', to: 'A2' }, { from: 'A1', to: 'XX' }], stageOf)).toEqual([]);
  });
});

describe('criticalStages (item 28)', () => {
  const stageOf = (c: string) => ({ A1: 'ACQ', C1: 'CIVIL', T1: 'TE' } as Record<string, string>)[c] ?? null;
  it('marks the stages a critical cross-stage edge touches', () => {
    const nodes = [{ code: 'A1', start: '2026-01-01', end: '2026-01-10' }, { code: 'C1', start: '2026-01-10', end: '2026-01-20' }, { code: 'T1', start: '2026-01-20', end: '2026-01-25' }];
    const cp = criticalPath(nodes, [{ from: 'A1', to: 'C1' }, { from: 'C1', to: 'T1' }]);
    expect([...criticalStages([{ from: 'A1', to: 'C1' }, { from: 'C1', to: 'T1' }], stageOf, cp)].sort()).toEqual(['ACQ', 'CIVIL', 'TE']);
  });
  it('marks nothing on a cycle', () => {
    const nodes = [{ code: 'A1', start: '2026-01-01', end: '2026-01-10' }, { code: 'C1', start: '2026-01-11', end: '2026-01-20' }];
    const cp = criticalPath(nodes, [{ from: 'A1', to: 'C1' }, { from: 'C1', to: 'A1' }]);
    expect(criticalStages([{ from: 'A1', to: 'C1' }], stageOf, cp).size).toBe(0);
  });
});

describe('taskGraph (item 28, the one grouping mechanism)', () => {
  const stages = [
    { code: 'A', name_en: 'Stage A', tasks: [
      { task_code: 'A1', name_en: 'a1', state: 'approved', actual_date: '2026-12-02', planned_date: '2026-12-02' },
      { task_code: 'A2', name_en: 'a2', state: 'na', planned_date: '2026-12-03' },
    ] },
    { code: 'B', name_en: 'Stage B', tasks: [
      { task_code: 'B1', name_en: 'b1', state: 'entry', planned_date: '2026-12-06' },
    ] },
  ];
  it('builds the stage map and nodes from the live tasks only, and rolls the edges and the critical stages up once', () => {
    const g = taskGraph(stages, [{ from: 'A1', to: 'B1' }, { from: 'A2', to: 'B1' }]);
    expect(g.stageOf('A1')).toBe('A');
    expect(g.stageOf('A2')).toBeNull(); // na tasks take no part
    expect(g.nodes.map((x) => x.code)).toEqual(['A1', 'B1']);
    expect(g.stageEdges).toEqual([{ from: 'A', to: 'B' }]);
    expect(g.cp.tasks.B1).toBeDefined();
    expect(g.criticalStageSet).toEqual(new Set(['A', 'B']));
  });
  it('two layouts over the same grid read the same graph', () => {
    const a = taskGraph(stages, [{ from: 'A1', to: 'B1' }]);
    const b = taskGraph(stages, [{ from: 'A1', to: 'B1' }]);
    expect(a.cp).toEqual(b.cp);
    expect(a.stageEdges).toEqual(b.stageEdges);
  });
});
