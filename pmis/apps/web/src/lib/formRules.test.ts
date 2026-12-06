import { describe, expect, it } from 'vitest';
import type { RegisterDefinition } from '@/api/types';
import { holds, isFilled, matches } from './formRules';
import { isHidden, sectionsFor, validateRecord } from './registerForms';

/** FT2-10 (8610): the conditions of the form designer, the same rule as the API (apps/api/src/registers/form-rules.ts). */
describe('form rules', () => {
  it('knows filled and empty values', () => {
    expect([undefined, null, '', '  ', []].map(isFilled)).toEqual([false, false, false, false, false]);
    expect([0, false, 'a', ['a']].map(isFilled)).toEqual([true, true, true, true]);
  });
  it('compares text without case or spaces, yes/no and lists', () => {
    expect(holds({ field: 'a', op: 'eq', value: 'Outsourced' }, { a: ' outsourced ' })).toBe(true);
    expect(holds({ field: 'a', op: 'eq', value: true }, { a: true })).toBe(true);
    expect(holds({ field: 'a', op: 'eq', value: false }, { a: false })).toBe(true);
    expect(holds({ field: 'a', op: 'eq', value: 'x' }, {})).toBe(false);
    expect(holds({ field: 'a', op: 'ne', value: 'x' }, {})).toBe(true);
    expect(holds({ field: 'a', op: 'ne', value: 'x' }, { a: 'x' })).toBe(false);
    expect(holds({ field: 'a', op: 'in', value: ['x', 'y'] }, { a: 'Y' })).toBe(true);
    expect(holds({ field: 'a', op: 'in', value: ['x'] }, { a: ['z', 'x'] })).toBe(true);
    expect(holds({ field: 'a', op: 'filled' }, { a: 'v' })).toBe(true);
    expect(holds({ field: 'a', op: 'empty' }, { a: '' })).toBe(true);
  });
  it('needs every condition, and no condition means always', () => {
    const c = [{ field: 'a', op: 'filled' as const }, { field: 'b', op: 'eq' as const, value: 'go' }];
    expect(matches(c, { a: 1, b: 'go' })).toBe(true);
    expect(matches(c, { a: 1, b: 'stop' })).toBe(false);
    expect(matches(null, {})).toBe(true);
    expect(matches([], {})).toBe(true);
  });
});

const def = (fields: RegisterDefinition['fields']): RegisterDefinition => ({ register_key: 'custom_probe', name_en: 'Probe', module_key: 'sites', site_scoped: false, multiple_per_site: true, approval_levels: 1, fields } as unknown as RegisterDefinition);
describe('the form of a register follows its design', () => {
  const d = def([
    { code: 'kind', label_en: 'Kind', type: 'text' },
    { code: 'reason', label_en: 'Reason', type: 'text', show_when: [{ field: 'kind', op: 'eq', value: 'other' }], required_when: [{ field: 'kind', op: 'eq', value: 'other' }] },
    { code: 'note', label_en: 'Note', type: 'text', required_when: [{ field: 'kind', op: 'filled' }] },
  ] as never);
  it('hides a column until its condition holds and drops it from the sections', () => {
    expect(isHidden('custom_probe', 'reason', { kind: 'x' }, d)).toBe(true);
    expect(isHidden('custom_probe', 'reason', { kind: 'other' }, d)).toBe(false);
    expect(sectionsFor(d, { kind: 'x' }).flatMap((s) => s.fields.map((f) => f.code))).toEqual(['kind', 'note']);
    expect(sectionsFor(d, { kind: 'other' }).flatMap((s) => s.fields.map((f) => f.code))).toEqual(['kind', 'reason', 'note']);
  });
  it('asks for a column that is required when its condition holds, and not for a hidden one', () => {
    expect(validateRecord(d, {}, null, '2026-12-06')).toEqual({});
    expect(validateRecord(d, { kind: 'x' }, null, '2026-12-06')).toEqual({ note: { code: 'required', params: undefined } });
    expect(Object.keys(validateRecord(d, { kind: 'other' }, null, '2026-12-06')).sort()).toEqual(['note', 'reason']);
    expect(validateRecord(d, { kind: 'other', reason: 'r', note: 'n' }, null, '2026-12-06')).toEqual({});
  });
});
