import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WBS_STRUCTURES_SETTINGS, nextWbsCode, raciErrors, wbsDepth, wbsStructuresSettingsErrors,
} from '../src/pmo-wbs/pmo-wbs-structures';

describe('WBS structures (9921)', () => {
  it('codes children under the parent with the configured separator and padding', () => {
    expect(nextWbsCode(null, 0)).toBe('01');
    expect(nextWbsCode('01', 2)).toBe('01.03');
    expect(nextWbsCode('A', 0, { separator: '-', pad: 3, auto_code: true, max_depth: 6 })).toBe('A-001');
    expect(wbsDepth('01.03.02')).toBe(3);
  });
  it('requires exactly one Accountable and a Responsible, without duplicates', () => {
    expect(raciErrors([{ user_id: 'u1', role: 'A' }, { user_id: 'u2', role: 'R' }])).toEqual([]);
    expect(raciErrors([{ user_id: 'u1', role: 'R' }])).toContain('exactly_one_accountable');
    expect(raciErrors([{ user_id: 'u1', role: 'A' }, { user_id: 'u1', role: 'A' }, { user_id: 'u2', role: 'R' }]))
      .toContain('duplicate_entry');
  });
  it('accepts the off-by-default settings and a full workflow definition', () => {
    expect(wbsStructuresSettingsErrors(DEFAULT_WBS_STRUCTURES_SETTINGS)).toEqual([]);
    const s = structuredClone(DEFAULT_WBS_STRUCTURES_SETTINGS);
    s.enabled = true;
    s.workflow.sequence = [{ code: 'S1', name_en: 'Design', name_ar: 'التصميم', order: 1 }];
    s.workflow.phases = [{ code: 'P1', name_en: 'Phase one', order: 1 }];
    s.workflow.gates = [{ code: 'G1', name_en: 'Gate one', order: 1 }];
    s.workflow.milestones = [{ code: 'M1', name_en: 'Milestone one', order: 1 }];
    s.workflow.tasks = [{ code: 'T1', name_en: 'Task one', order: 1 }];
    expect(wbsStructuresSettingsErrors(s)).toEqual([]);
  });
  it('refuses duplicate codes, bad coding and unknown structure kinds', () => {
    const s = structuredClone(DEFAULT_WBS_STRUCTURES_SETTINGS);
    s.workflow.gates = [
      { code: 'G1', name_en: 'Gate', order: 1 },
      { code: 'G1', name_en: 'Gate again', order: 2 },
    ];
    s.coding.pad = 9;
    s.structure_kinds = ['obs', 'nope' as never];
    const errs = wbsStructuresSettingsErrors(s);
    expect(errs).toContain('workflow.gates.duplicate_code');
    expect(errs).toContain('coding.pad');
    expect(errs).toContain('structure_kinds');
  });
});
