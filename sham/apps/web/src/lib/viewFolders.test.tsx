import { describe, expect, it } from 'vitest';
import { addRecent, folderOf, foldersOf, RECENT_MAX } from './viewFolders';

describe('N-089 view folders and recent filters', () => {
  it('reads the folder of a view and lists the folders sorted', () => {
    const v = [{ filters: { _folder: 'Weekly' } }, { filters: {} }, { filters: { _folder: 'Audit' } }, { filters: { _folder: 'Weekly' } }];
    expect(folderOf(v[0])).toBe('Weekly');
    expect(folderOf(v[1])).toBe('');
    expect(foldersOf(v)).toEqual(['Audit', 'Weekly']);
  });
  it('keeps the latest filters first, without duplicates, at most the limit', () => {
    let l: { q: string }[] = [];
    for (let i = 0; i < 10; i++) l = addRecent(l, { q: String(i) });
    expect(l).toHaveLength(RECENT_MAX);
    expect(l[0]).toEqual({ q: '9' });
    const same = addRecent(l, { q: '9' });
    expect(same).toBe(l);
    expect(addRecent(l, { q: '7' }).map((x) => x.q)).toEqual(['7', '9', '8', '6', '5', '4']);
  });
});
