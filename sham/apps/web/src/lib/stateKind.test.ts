import { describe, expect, it } from 'vitest';
import { KIND_TONE, statesWithoutKind, suggestKind } from './stateKind';

describe('stateKind', () => {
  it('suggests a kind from the name', () => {
    expect(suggestKind('Approved')).toBe('done');
    expect(suggestKind('in_review')).toBe('wait');
    expect(suggestKind('voided')).toBe('late');
    expect(suggestKind('entry')).toBe('lock');
    expect(suggestKind('in_approval')).toBe('open');
    expect(suggestKind('Zeta')).toBeUndefined();
  });
  it('lists states with no kind', () => {
    expect(statesWithoutKind([{ key: 'a', kind: 'done' }, { key: 'b' }, { key: 'c', kind: null }])).toEqual(['b', 'c']);
  });
  it('has a tone per kind', () => { expect(Object.keys(KIND_TONE).sort()).toEqual(['done', 'late', 'lock', 'open', 'wait']); });
});
