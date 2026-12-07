import { describe, expect, it } from 'vitest';
import { applyMention, matchMentions, mentionQuery, splitMentions, type MentionTarget } from './mentions';

const people: MentionTarget[] = [
  { id: '1', display_name: 'Demo User 03', employee_id: '1103' },
  { id: '2', display_name: 'Ali A', employee_id: '1201' },
  { id: '3', display_name: 'Ali A B', employee_id: '1202' },
];

describe('mentions (CON-1)', () => {
  it('sees an @-query only at the start or after whitespace', () => {
    expect(mentionQuery('Hi @Dem', 7)).toEqual({ start: 3, query: 'Dem' });
    expect(mentionQuery('mail@x', 6)).toBeNull();
    expect(mentionQuery('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionQuery('two @lines\n@sec', 15)).toEqual({ start: 11, query: 'sec' });
  });
  it('matches case-insensitively, longest name first', () => {
    expect(matchMentions(people, 'ali').map((t) => t.display_name)).toEqual(['Ali A B', 'Ali A']);
    expect(matchMentions(people, 'USER 03')[0]?.id).toBe('1');
    expect(matchMentions(people, 'nobody')).toEqual([]);
  });
  it('inserts the picked name with a trailing space and moves the caret', () => {
    expect(applyMention('Hi @Dem there', 7, 'Demo User 03')).toEqual({ value: 'Hi @Demo User 03  there', caret: 17 });
  });
  it('splits a body into plain text and mention chips; unknown names stay plain', () => {
    const segs = splitMentions('Hi @Ali A B and @Ghost, cc @Ali A.', people);
    expect(segs.map((s) => s.text)).toEqual(['Hi ', '@Ali A B', ' and @Ghost, cc ', '@Ali A', '.']);
    expect(segs[1]?.target?.employee_id).toBe('1202');
    expect(segs[3]?.target?.employee_id).toBe('1201');
  });
});
