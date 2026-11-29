import { describe, expect, it } from 'vitest';
import { ruleIssue } from './fieldRules';
import { validateRecord } from './registerForms';
import type { RegisterDefinition } from '@/api/types';

describe('E8 field rules', () => {
  it('range and pattern, only for a present value', () => {
    expect(ruleIssue({ min: 1, max: 10 }, 5)).toBeNull();
    expect(ruleIssue({ min: 1, max: 10 }, '11')).toBe('out_of_range');
    expect(ruleIssue({ min: 1 }, 0)).toBe('out_of_range');
    expect(ruleIssue({ min: 1, max: 10 }, '')).toBeNull();
    expect(ruleIssue({ pattern: '^[A-Z]{3}-[0-9]+$' }, 'ABC-12')).toBeNull();
    expect(ruleIssue({ pattern: '^[A-Z]{3}-[0-9]+$' }, 'abc')).toBe('pattern');
    expect(ruleIssue({ pattern: '(' }, 'x')).toBeNull();
    expect(ruleIssue(null, 'x')).toBeNull();
  });
  it('the form check carries the rules of the column', () => {
    const def = { register_key: 'custom_x', name_en: 'X', fields: [{ code: 'qty', label_en: 'Qty', type: 'number', rules: { min: 1, max: 5 } }, { code: 'ref', label_en: 'Ref', type: 'text', rules: { pattern: '^R[0-9]+$' } }] } as unknown as RegisterDefinition;
    const r = validateRecord(def, { qty: 9, ref: 'x' }, null, '2026-11-29');
    expect(r.qty?.code).toBe('out_of_range');
    expect(r.ref?.code).toBe('pattern');
    expect(validateRecord(def, { qty: 3, ref: 'R12' }, null, '2026-11-29')).toEqual({});
  });
});
