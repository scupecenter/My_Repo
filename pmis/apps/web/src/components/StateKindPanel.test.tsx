import { describe, expect, it } from 'vitest';
import { isStateList } from './StateKindPanel';

describe('isStateList', () => {
  it('matches status lists only', () => {
    expect(isStateList({ code: 'PermitStatus', name_en: 'Permit status' })).toBe(true);
    expect(isStateList({ code: 'Trade', name_en: 'Trade' })).toBe(false);
  });
});
