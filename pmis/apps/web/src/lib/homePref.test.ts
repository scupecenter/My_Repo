import { describe, expect, it } from 'vitest';
import { homeChoices, homePath, homePrefRoute } from './homePref';

describe('home screen (N-082; deep review item 20, migration 4071)', () => {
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
  it('resolves own dimension, then the legacy draft choice, then the organization default, else the role home', () => {
    expect(homePrefRoute('inbox', '/approvals', 'dashboard')).toBe('/inbox');
    expect(homePrefRoute('default', '/approvals', 'dashboard')).toBe('/approvals');
    expect(homePrefRoute(undefined, '/approvals', 'dashboard')).toBe('/approvals');
    expect(homePrefRoute(undefined, null, 'dashboard')).toBe('/dashboard');
    expect(homePrefRoute(undefined, undefined, 'dashboard')).toBe('/dashboard');
    expect(homePrefRoute(undefined, null, 'default')).toBeNull();
    expect(homePrefRoute(undefined, null, undefined)).toBeNull();
    expect(homePrefRoute('nope', null, 'nope2')).toBeNull();
  });
});
