import { describe, expect, it } from 'vitest';
import { checklistEvidence } from './checklistEvidence';

const fields = [
  { key: 'a', type: 'check', photo: 'required' as const }, { key: 'b', type: 'check', photo: 'optional' as const },
  { key: 'c', type: 'check', photo: 'none' as const }, { key: 'd', type: 'text' },
];

describe('checklistEvidence', () => {
  it('has no dot when no ticked item takes a photo', () => expect(checklistEvidence(fields, { c: true, d: 'x' }, [])).toBeUndefined());
  it('is green when every ticked item that takes a photo has one', () => expect(checklistEvidence(fields, { a: true, b: true }, ['a', 'b'])).toMatchObject({ state: 'green', need: 2, approved: 2 }));
  it('is yellow when only an optional photo is missing', () => expect(checklistEvidence(fields, { a: true, b: true }, ['a'])).toMatchObject({ state: 'yellow', need: 2, approved: 1, pending: 1 }));
  it('is red when a required photo is missing', () => expect(checklistEvidence(fields, { a: true }, [])).toMatchObject({ state: 'red', missing: 1 }));
  it('ignores items that are not ticked', () => expect(checklistEvidence(fields, { a: false, b: true }, ['b'])).toMatchObject({ state: 'green', need: 1 }));
});
