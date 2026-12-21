import { describe, expect, it } from 'vitest';
import { planReplace, replaceIn } from './findReplace';

const o = { find: 'Tripoli', replace: 'Tripoli East', matchCase: false, wholeValue: false };

describe('find and replace (N-058)', () => {
  it('replaces every match, ignoring case by default, and leaves other text alone', () => {
    expect(replaceIn('tripoli and TRIPOLI', o)).toBe('Tripoli East and Tripoli East');
    expect(replaceIn('Benghazi', o)).toBeNull();
  });
  it('can match case and match the whole value only', () => {
    expect(replaceIn('tripoli', { ...o, matchCase: true })).toBeNull();
    expect(replaceIn('Tripoli', { ...o, wholeValue: true, replace: 'X' })).toBe('X');
    expect(replaceIn('Tripoli 2', { ...o, wholeValue: true, replace: 'X' })).toBeNull();
  });
  it('treats the text as plain text, not a pattern, and an empty find matches nothing', () => {
    expect(replaceIn('a.b a+b', { ...o, find: 'a.b', replace: 'Z' })).toBe('Z a+b');
    expect(replaceIn('a$b', { ...o, find: '$', replace: '€' })).toBe('a€b');
    expect(replaceIn('abc', { ...o, find: '' })).toBeNull();
  });
  it('plans only the rows that change', () => {
    const p = planReplace([{ id: '1', label: 'A', value: 'Tripoli' }, { id: '2', label: 'B', value: 'Sirte' }], o);
    expect(p).toEqual([{ id: '1', label: 'A', before: 'Tripoli', after: 'Tripoli East' }]);
  });
});
