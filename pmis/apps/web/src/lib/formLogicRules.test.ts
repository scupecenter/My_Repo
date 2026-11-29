import { describe, expect, it } from 'vitest';
import { defaultFromOf, defaultsAfter, requiredByRule } from './showIf';
import { validateRecord } from './registerForms';
import type { RegisterDefinition } from '@/api/types';

const fields = [
  { code: 'kind', label_en: 'Kind', type: 'text' },
  { code: 'why', label_en: 'Why', type: 'text', required_if: { field: 'kind', op: 'eq', value: 'other' } },
  { code: 'hidden_why', label_en: 'H', type: 'text', required_if: { field: 'kind', op: 'eq', value: 'other' }, show_if: { field: 'kind', op: 'eq', value: 'never' } },
  { code: 'copy', label_en: 'Copy', type: 'text', default_from: { field: 'kind' } },
];
const def = { register_key: 'custom_x', name_en: 'X', fields } as unknown as RegisterDefinition;

describe('N-084 part 2: required-if and default-from', () => {
  it('required-if holds only while its rule holds and the column is not hidden', () => {
    expect(requiredByRule('why', fields, { kind: 'other' })).toBe(true);
    expect(requiredByRule('why', fields, { kind: 'a' })).toBe(false);
    expect(requiredByRule('hidden_why', fields, { kind: 'other' })).toBe(false);
    expect(requiredByRule('kind', fields, { kind: 'other' })).toBe(false);
  });
  it('the form check flags an empty conditionally required column and clears it once filled', () => {
    expect(validateRecord(def, { kind: 'other' }, null, '2026-11-29').why).toMatchObject({ code: 'required_if' });
    expect(validateRecord(def, { kind: 'other', why: 'x' }, null, '2026-11-29').why).toBeUndefined();
    expect(validateRecord(def, { kind: 'a' }, null, '2026-11-29').why).toBeUndefined();
  });
  it('default-from fills an empty column when the other changes, until the person types in it', () => {
    const rules = defaultFromOf(fields);
    expect(rules).toEqual({ copy: 'kind' });
    expect(defaultsAfter('kind', rules, { kind: 'a' }, new Set())).toEqual({ copy: 'a' });
    expect(defaultsAfter('kind', rules, { kind: 'a', copy: 'mine' }, new Set())).toEqual({});
    expect(defaultsAfter('kind', rules, { kind: 'b' }, new Set(['copy']))).toEqual({});
    expect(defaultsAfter('kind', rules, { kind: '' }, new Set())).toEqual({});
  });
});
