import { describe, expect, it } from 'vitest';
import { planReplace, replaceIn } from './findReplace';

const o = { find: 'Town A', replace: 'Town A East', matchCase: false, wholeValue: false };

describe('find and replace (N-058)', () => {
  it('replaces every match, ignoring case by default, and leaves other text alone', () => {
    expect(replaceIn('town a and TOWN A', o)).toBe('Town A East and Town A East');
    expect(replaceIn('Town C', o)).toBeNull();
  });
  it('can match case and match the whole value only', () => {
    expect(replaceIn('town a', { ...o, matchCase: true })).toBeNull();
    expect(replaceIn('Town A', { ...o, wholeValue: true, replace: 'X' })).toBe('X');
    expect(replaceIn('Town A 2', { ...o, wholeValue: true, replace: 'X' })).toBeNull();
  });
  it('treats the text as plain text, not a pattern, and an empty find matches nothing', () => {
    expect(replaceIn('a.b a+b', { ...o, find: 'a.b', replace: 'Z' })).toBe('Z a+b');
    expect(replaceIn('a$b', { ...o, find: '$', replace: '€' })).toBe('a€b');
    expect(replaceIn('abc', { ...o, find: '' })).toBeNull();
  });
  it('plans only the rows that change', () => {
    const p = planReplace([{ id: '1', label: 'A', value: 'Town A' }, { id: '2', label: 'B', value: 'Town B' }], o);
    expect(p).toEqual([{ id: '1', label: 'A', before: 'Town A', after: 'Town A East' }]);
  });
});
