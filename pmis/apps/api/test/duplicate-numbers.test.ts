import { describe, expect, it } from 'vitest';
import { DUPLICATE_WARNED_FIELDS, normaliseNumber } from '../src/registers/duplicate-numbers';

describe('B2 duplicate PR / PO number warning', () => {
  it('compares the trimmed number without case, and never an empty or non-text value', () => {
    expect(normaliseNumber('  PR-2026-014 ')).toBe('pr-2026-014');
    expect(normaliseNumber('')).toBe('');
    expect(normaliseNumber('   ')).toBe('');
    expect(normaliseNumber(15)).toBe('');
    expect(normaliseNumber(null)).toBe('');
  });
  it('checks the PR and PO / WO numbers of Procurement and the PR number of Grid power only', () => {
    expect(DUPLICATE_WARNED_FIELDS).toEqual({ procurement: ['pr_no', 'po_wo_no'], grid_power: ['pr_no'] });
  });
});
