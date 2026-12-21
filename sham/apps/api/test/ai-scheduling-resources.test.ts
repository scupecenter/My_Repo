import { describe, expect, it } from 'vitest';
import {
  AI_SCHEDULING_DEFAULTS, checkSchedule, followUpDraft, resourceConflicts, validateRiskLink,
} from '../src/pmo-features/ai-scheduling-resources.rules';

describe('AI-09.01/03/05 (off by default)', () => {
  it('defaults off; valid schedule passes, any constraint breach fails', () => {
    expect(Object.values(AI_SCHEDULING_DEFAULTS).every((s) => s.enabled === false)).toBe(true);
    const tasks = [
      { key: 'a', start: '2026-12-15T08:00:00Z', end: '2026-12-15T12:00:00Z', depends_on: [], resource: 'crew1', units: 1 },
      { key: 'b', start: '2026-12-15T12:00:00Z', end: '2026-12-15T16:00:00Z', depends_on: ['a'], resource: 'crew1', units: 1 },
    ];
    const ok = checkSchedule(tasks, { resource_capacity: { crew1: 1 }, non_working_days: ['2026-12-18'] });
    expect(ok.ok).toBe(true); expect(ok.requires_human_approval).toBe(true); expect(ok.edits_approved_plan).toBe(false);
    const bad = checkSchedule([{ ...tasks[1]!, start: '2026-12-15T10:00:00Z' }, tasks[0]!], { resource_capacity: { crew1: 1 }, non_working_days: [] });
    expect(bad.ok).toBe(false);
    expect(bad.violations.join()).toContain('starts_before_dependency');
    const holiday = checkSchedule([{ ...tasks[0]!, start: '2026-12-18T08:00:00Z', end: '2026-12-18T12:00:00Z' }], { resource_capacity: {}, non_working_days: ['2026-12-18'] });
    expect(holiday.violations.join()).toContain('non_working_day');
  });
  it('resource overload/skill conflicts with a redistribution proposal', () => {
    const r = resourceConflicts(
      [
        { resource: 'crew1', task: 'a', start: '2026-12-15T08:00:00Z', end: '2026-12-15T12:00:00Z', units: 1, skill_required: 'rf' },
        { resource: 'crew1', task: 'b', start: '2026-12-15T09:00:00Z', end: '2026-12-15T13:00:00Z', units: 1 },
      ],
      [{ resource: 'crew1', capacity: 1, skills: [] }, { resource: 'crew2', capacity: 2, skills: ['rf'] }],
    );
    expect(r.conflicts.join()).toContain('skill_missing:rf');
    expect(r.conflicts.join()).toContain('overload');
    expect(r.redistribution.length).toBeGreaterThan(0);
  });
  it('risk must link to records with data signals; follow-up is an approval-gated draft', () => {
    expect(validateRiskLink({ risk_key: 'r1', linked: [], signals: [] })).toHaveLength(2);
    const good = { risk_key: 'r1', linked: [{ kind: 'task' as const, id: 't1' }], signals: ['delay 5d cited'] };
    expect(validateRiskLink(good)).toEqual([]);
    const draft = followUpDraft(good, 'owner1', '2026-12-20T00:00:00Z');
    expect(draft.kind).toBe('draft_task'); expect(draft.requires_approval).toBe(true);
  });
});
