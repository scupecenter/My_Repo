import { describe, expect, it } from 'vitest';
import { computeCpm, dayToOrdinal, normalizeCpmSettings, ordinalToDay, whatIfDelay } from './cpm';

const row = (r: ReturnType<typeof computeCpm>, code: string) => r.rows.find((x) => x.code === code)!;

describe('computeCpm', () => {
  it('FS chain: float only on the parallel branch', () => {
    const r = computeCpm(
      [
        { code: 'A', durationDays: 3 },
        { code: 'B', durationDays: 2 },
        { code: 'C', durationDays: 4 },
        { code: 'D', durationDays: 1 },
      ],
      [
        { from: 'A', to: 'B', type: 'FS' },
        { from: 'A', to: 'C', type: 'FS' },
        { from: 'B', to: 'D', type: 'FS' },
        { from: 'C', to: 'D', type: 'FS' },
      ],
    );
    expect(r.cycle).toBeNull();
    expect(r.finish).toBe(8);
    expect(r.criticalPath).toEqual(['A', 'C', 'D']);
    expect(row(r, 'B').totalFloat).toBe(2);
    expect(row(r, 'B').freeFloat).toBe(2);
    expect(row(r, 'C').totalFloat).toBe(0);
  });

  it('SS, FF and SF with lag and lead', () => {
    const r = computeCpm(
      [
        { code: 'A', durationDays: 10 },
        { code: 'B', durationDays: 4 },
        { code: 'C', durationDays: 2 },
        { code: 'D', durationDays: 3 },
      ],
      [
        { from: 'A', to: 'B', type: 'SS', lagDays: 3 },
        { from: 'A', to: 'C', type: 'FF', lagDays: 1 },
        { from: 'B', to: 'D', type: 'SF', lagDays: 6 },
      ],
    );
    expect(row(r, 'B').earlyStart).toBe(3);
    expect(row(r, 'C').earlyStart).toBe(9); // finishes one day after A
    expect(row(r, 'D').earlyStart).toBe(6); // B start 3 + lag 6 - duration 3
    expect(r.finish).toBe(11);
  });

  it('negative lag is a lead and notBefore constrains the start', () => {
    const r = computeCpm(
      [
        { code: 'A', durationDays: 5 },
        { code: 'B', durationDays: 2, notBefore: 6 },
      ],
      [{ from: 'A', to: 'B', type: 'FS', lagDays: -2 }],
    );
    expect(row(r, 'B').earlyStart).toBe(6);
    expect(row(r, 'A').totalFloat).toBe(3);
    expect(row(r, 'A').freeFloat).toBe(3);
  });

  it('reports a cycle instead of throwing and ignores unknown codes', () => {
    const r = computeCpm(
      [
        { code: 'A', durationDays: 1 },
        { code: 'B', durationDays: 1 },
      ],
      [
        { from: 'A', to: 'B', type: 'FS' },
        { from: 'B', to: 'A', type: 'FS' },
        { from: 'A', to: 'ZZ', type: 'FS' },
      ],
    );
    expect(r.cycle).toEqual(['A', 'B']);
    expect(r.rows).toEqual([]);
  });

  it('baseline variance and near-critical threshold from settings', () => {
    const r = computeCpm(
      [
        { code: 'A', durationDays: 3, baselineFinish: 2 },
        { code: 'B', durationDays: 2 },
      ],
      [],
      { nearCriticalFloatDays: 1 },
    );
    expect(row(r, 'A').baselineVarianceDays).toBe(1);
    expect(row(r, 'B').baselineVarianceDays).toBeNull();
    expect(row(r, 'B').critical).toBe(true); // float 1, within the threshold
  });
});

describe('whatIfDelay', () => {
  it('a delay inside float does not move the finish; beyond float it does', () => {
    const tasks = [
      { code: 'A', durationDays: 3 },
      { code: 'B', durationDays: 2 },
      { code: 'C', durationDays: 4 },
    ];
    const deps = [
      { from: 'A', to: 'B', type: 'FS' as const },
      { from: 'A', to: 'C', type: 'FS' as const },
    ];
    expect(whatIfDelay(tasks, deps, 'B', 2)!.finishShift).toBe(0);
    const w = whatIfDelay(tasks, deps, 'B', 3)!;
    expect(w.finishShift).toBe(1);
    expect(w.newlyCritical).toContain('B');
    expect(whatIfDelay(tasks, deps, 'ZZ', 1)).toBeNull();
  });
});

describe('working calendar', () => {
  // 2026-01-01 is a Thursday. Weekend Friday/Saturday (5, 6).
  const start = Math.floor(Date.parse('2026-01-01T00:00:00Z') / 86_400_000);
  const cal = { weekendDays: [5, 6], holidays: [start + 4] }; // Monday 2026-01-05 is a holiday
  it('ordinalToDay skips weekend and holidays', () => {
    expect(ordinalToDay(start, 0, cal)).toBe(start); // Thu
    expect(ordinalToDay(start, 1, cal)).toBe(start + 3); // Sun (Fri/Sat skipped)
    expect(ordinalToDay(start, 2, cal)).toBe(start + 5); // Tue (Mon holiday)
    expect(dayToOrdinal(start, start + 5, cal)).toBe(2);
  });
});

describe('normalizeCpmSettings', () => {
  it('defaults mirror the seeded setting and invalid values fall back', () => {
    expect(normalizeCpmSettings(null).recalculation).toBe('on_change');
    expect(normalizeCpmSettings({ weekendDays: [0, 6, 9, 6], nearCriticalFloatDays: -3 }).weekendDays).toEqual([0, 6]);
    expect(normalizeCpmSettings({ nearCriticalFloatDays: -3 }).nearCriticalFloatDays).toBe(0);
    expect(normalizeCpmSettings({ recalculation: 'manual', enabled: false }).enabled).toBe(false);
  });
});
