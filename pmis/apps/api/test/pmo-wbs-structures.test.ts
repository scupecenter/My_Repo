import { describe, expect, it } from 'vitest';
import { nextWbsCode, raciErrors, wbsDepth } from '../src/pmo-wbs/pmo-wbs-structures';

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
});
