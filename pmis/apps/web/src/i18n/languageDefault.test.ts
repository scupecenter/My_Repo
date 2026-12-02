// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** 4581 (settings deep review item 23): the first paint of a browser without a language choice follows the cached appearance language. */
describe('language default (4581)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('a browser with no choice starts in the cached appearance language', async () => {
    localStorage.setItem('pmis.appearance', JSON.stringify({ language: 'ar' }));
    const i18n = (await import('./index')).default;
    expect(i18n.language).toBe('ar');
  });

  it('an explicit choice of this browser wins over the cached appearance language', async () => {
    localStorage.setItem('pmis.appearance', JSON.stringify({ language: 'ar' }));
    localStorage.setItem('pmis.locale', 'en');
    const i18n = (await import('./index')).default;
    expect(i18n.language).toBe('en');
  });

  it('no choice and no cache: the code language, as before', async () => {
    const i18n = (await import('./index')).default;
    expect(i18n.language).toBe('en');
  });
});
