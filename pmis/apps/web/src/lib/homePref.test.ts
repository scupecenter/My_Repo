import { describe, expect, it } from 'vitest';
import { homeChoices, homePath } from './homePref';

describe('home screen (N-082)', () => {
  it('opens the chosen screen only when it is in the person\'s menu', () => {
    expect(homePath('/inbox', ['my_work', 'inbox'])).toBe('/inbox');
    expect(homePath('/approvals', ['my_work', 'inbox'])).toBe('/my-work');
    expect(homePath('/nowhere', ['my_work'])).toBe('/my-work');
  });
  it('falls back to the role default with no choice', () => {
    expect(homePath(null, ['dashboard'])).toBe('/dashboard');
    expect(homePath(undefined, ['my_work', 'dashboard'])).toBe('/my-work');
  });
  it('lists only the screens of the menu', () => {
    expect(homeChoices(['inbox', 'zzz']).map((c) => c.key)).toEqual(['inbox']);
    expect(homeChoices(undefined)).toEqual([]);
  });
});
