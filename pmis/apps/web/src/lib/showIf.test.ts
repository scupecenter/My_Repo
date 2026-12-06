import { describe, expect, it } from 'vitest';
import { showIfHolds, type ShowIfRule } from './showIf';

const ctx = (data: Record<string, unknown>, state = 'entry', roles: string[] = ['engineer']) => ({ data, state, roles });

describe('show-if rule (UX-4, display only)', () => {
  it('shows a field with no rule, and a required field whatever the rule says', () => {
    expect(showIfHolds(null, ctx({}))).toBe(true);
    expect(showIfHolds({ states: ['approved'] }, ctx({}), true)).toBe(true);
  });
  it('by value: eq, ne, in, filled, empty, on text and on multi-values', () => {
    const r = (op: 'eq' | 'ne' | 'in' | 'filled' | 'empty', value?: unknown): ShowIfRule => ({ when: [{ field: 'kind', op, value }] });
    expect(showIfHolds(r('eq', 'a'), ctx({ kind: 'a' }))).toBe(true);
    expect(showIfHolds(r('eq', 'a'), ctx({ kind: 'b' }))).toBe(false);
    expect(showIfHolds(r('eq', 'a'), ctx({}))).toBe(false);
    expect(showIfHolds(r('ne', 'a'), ctx({}))).toBe(true);
    expect(showIfHolds(r('in', ['a', 'b']), ctx({ kind: ['x', 'b'] }))).toBe(true);
    expect(showIfHolds(r('filled'), ctx({ kind: '' }))).toBe(false);
    expect(showIfHolds(r('empty'), ctx({ kind: [] }))).toBe(true);
  });
  it('state and role must both hold with the values', () => {
    const rule: ShowIfRule = { when: [{ field: 'kind', op: 'eq', value: 'a' }], states: ['entry', 'new'], roles: ['engineer'] };
    expect(showIfHolds(rule, ctx({ kind: 'a' }))).toBe(true);
    expect(showIfHolds(rule, ctx({ kind: 'a' }, 'approved'))).toBe(false);
    expect(showIfHolds(rule, ctx({ kind: 'a' }, 'entry', ['auditor']))).toBe(false);
    expect(showIfHolds(rule, ctx({ kind: 'b' }))).toBe(false);
  });
});
