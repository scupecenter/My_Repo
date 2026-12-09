import { describe, expect, it } from 'vitest';
import { planReplace, replaceIn } from './findReplace';

const o = { find: 'Region 1', replace: 'Region 1 East', matchCase: false, wholeValue: false };

describe('find and replace (N-058)', () => {
  it('replaces every match, ignoring case by default, and leaves other text alone', () => {
    expect(replaceIn('region 1 and REGION 1', o)).toBe('Region 1 East and Region 1 East');
    expect(replaceIn('Region 5', o)).toBeNull();
  });
  it('can match case and match the whole value only', () => {
    expect(replaceIn('region1', { ...o, matchCase: true })).toBeNull();
    expect(replaceIn('Region 1', { ...o, wholeValue: true, replace: 'X' })).toBe('X');
    expect(replaceIn('Region 1 2', { ...o, wholeValue: true, replace: 'X' })).toBeNull();
  });
  it('treats the text as plain text, not a pattern, and an empty find matches nothing', () => {
    expect(replaceIn('a.b a+b', { ...o, find: 'a.b', replace: 'Z' })).toBe('Z a+b');
    expect(replaceIn('a$b', { ...o, find: '$', replace: '€' })).toBe('a€b');
    expect(replaceIn('abc', { ...o, find: '' })).toBeNull();
  });
  it('plans only the rows that change', () => {
    const p = planReplace([{ id: '1', label: 'A', value: 'Region 1' }, { id: '2', label: 'B', value: 'Sirte' }], o);
    expect(p).toEqual([{ id: '1', label: 'A', before: 'Region 1', after: 'Region 1 East' }]);
  });
});
