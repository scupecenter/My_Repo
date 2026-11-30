import { describe, expect, it } from 'vitest';
import { applyReports } from '../src/dashboard/curve-reports';

/** Contract 0.15.1191: the rule that puts the Site Daily Reports into the progress curve, with numbers. */
describe('applyReports', () => {
  const rows = [
    { key: 'T1', progress_pct: 40 },
    { key: 'T2', progress_pct: 60 },
    { key: 'T3', progress_pct: 20 },
    { key: 'T4', progress_pct: null },
  ];

  it('replaces the task figure of a site whose report is dated after its last approved task and moves the project by the mean difference', () => {
    // T1 report 50 (task 40, +10), T2 report 54 (task 60, -6); four sites in scope: 50 + (10 - 6) / 4 = 51
    const r = applyReports(50, rows, [
      { code: 'T1', pct: '50', rdate: '2026-11-20', last_task: '2026-11-10' },
      { code: 'T2', pct: 54, rdate: '2026-11-21', last_task: null },
    ]);
    expect(r.fed).toBe(2);
    expect(r.progress).toBeCloseTo(51, 6);
  });

  it('keeps the task figure when the report is not dated after the last approved task date (same day counts as not after)', () => {
    const r = applyReports(50, rows, [
      { code: 'T1', pct: '90', rdate: '2026-11-10', last_task: '2026-11-10' },
      { code: 'T3', pct: '90', rdate: '2026-11-05', last_task: '2026-11-10' },
    ]);
    expect(r).toEqual({ progress: 50, fed: 0 });
  });

  it('ignores a site without a task figure, and a report for a site that is not in scope', () => {
    const r = applyReports(50, rows, [
      { code: 'T4', pct: '80', rdate: '2026-11-20', last_task: null },
      { code: 'T9', pct: '80', rdate: '2026-11-20', last_task: null },
    ]);
    expect(r).toEqual({ progress: 50, fed: 0 });
  });

  it('clamps a report to 0 to 100 and the project figure to 0 to 100', () => {
    const up = applyReports(98, [{ key: 'A', progress_pct: 10 }], [{ code: 'A', pct: '250', rdate: '2026-11-20', last_task: null }]);
    expect(up).toEqual({ progress: 100, fed: 1 });
    const down = applyReports(2, [{ key: 'A', progress_pct: 90 }], [{ code: 'A', pct: '-5', rdate: '2026-11-20', last_task: null }]);
    expect(down).toEqual({ progress: 0, fed: 1 });
  });

  it('changes nothing when no site is in scope', () => {
    expect(applyReports(33, [], [{ code: 'T1', pct: '90', rdate: '2026-11-20', last_task: null }])).toEqual({ progress: 33, fed: 0 });
  });
});
