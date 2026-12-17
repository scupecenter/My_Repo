import { describe, expect, it } from 'vitest';
import { groupWarnings, milestoneWeightSuggestion, milestoneWeightWarning, projectedTotal } from './slaWeightModel';

const totals = [
  { group: 'CW', total: 60, tasks: 3, ok: false },
  { group: 'TE', total: 100, tasks: 2, ok: true },
];
const off = { counts: false, value: 0, group: null };

describe('projectedTotal', () => {
  it('adds a new counted task to its group', () => {
    expect(projectedTotal(totals, 'CW', off, { counts: true, value: 40, group: 'CW' })).toBe(100);
  });
  it('replaces what the task already contributes', () => {
    const cur = { counts: true, value: 10, group: 'CW' };
    expect(projectedTotal(totals, 'CW', cur, { counts: true, value: 40, group: 'CW' })).toBe(90);
  });
  it('removes a task that leaves the group', () => {
    const cur = { counts: true, value: 10, group: 'TE' };
    expect(projectedTotal(totals, 'TE', cur, off)).toBe(90);
  });
  it('treats an unknown group as 0 before the change', () => {
    expect(projectedTotal(totals, 'HOTO', off, { counts: true, value: 5, group: 'HOTO' })).toBe(5);
  });
});

describe('groupWarnings', () => {
  it('warns about groups that do not total 100 after the change', () => {
    const w = groupWarnings(totals, off, { counts: true, value: 5, group: 'CW' });
    expect(w).toEqual([{ group: 'CW', total: 65 }]);
  });
  it('is silent when every group totals 100', () => {
    expect(groupWarnings(totals, { counts: true, value: 60, group: 'CW' }, { counts: true, value: 60, group: 'CW' }).filter((x) => x.group === 'TE')).toEqual([]);
  });
});

describe('milestoneWeightWarning', () => {
  it('is silent when the milestone does not count or matches the sum of its tasks', () => {
    expect(milestoneWeightWarning(off, 40)).toBeNull();
    expect(milestoneWeightWarning({ counts: true, value: 40, group: 'CW' }, 40)).toBeNull();
  });
  it('warns with both numbers when the explicit weight differs from the task sum', () => {
    expect(milestoneWeightWarning({ counts: true, value: 20, group: 'CW' }, 40)).toEqual({ value: 20, sum: 40 });
  });
});

describe('milestoneWeightSuggestion', () => {
  const on = { enabled: true, show_difference: true, warn_over_100: true, allow_apply: true };
  it('suggests the sum of the counting task weights with the difference, advice only', () => {
    expect(milestoneWeightSuggestion({ counts: true, value: 20, group: 'CW' }, 40, 3, on))
      .toEqual({ suggested: 40, diff: 20, applicable: true, over100: false, show: true, canApply: true });
  });
  it('is not applicable over 100 or with no counting tasks', () => {
    expect(milestoneWeightSuggestion(off, 120, 3, on)).toMatchObject({ applicable: false, over100: true, canApply: false });
    expect(milestoneWeightSuggestion(off, 0, 0, on)).toMatchObject({ applicable: false, canApply: false });
  });
  it('the setting can hide the suggestion or remove the apply action', () => {
    expect(milestoneWeightSuggestion(off, 40, 3, { ...on, enabled: false })).toMatchObject({ show: false, canApply: false });
    expect(milestoneWeightSuggestion(off, 40, 3, { ...on, allow_apply: false })).toMatchObject({ show: true, canApply: false });
  });
});
