import { describe, expect, it } from 'vitest';
import ar from './ar.json';
import en from './en.json';
import i18n, { applyLocale, currentLocale, ensureLocale } from './index';

// SKILLS-FIX-20261218-18: neither catalogue is eager in production; test/setup.ts registers both
// synchronously, so switching here must stay synchronous exactly as the eager bundles behaved.
describe('lazy language catalogues', () => {
  it('switches synchronously when the bundle is already registered (tests)', async () => {
    await ensureLocale('ar');
    expect(currentLocale()).toBe('ar');
    expect(i18n.t('auth.switch_lang')).not.toBe('auth.switch_lang');
    await ensureLocale('en');
    expect(currentLocale()).toBe('en');
  });

  it('applyLocale sets storage, lang and dir and resolves with the language active', async () => {
    await applyLocale('ar');
    expect(localStorage.getItem('workspace.locale')).toBe('ar');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    await applyLocale('en');
    expect(localStorage.getItem('workspace.locale')).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('Arabic covers every English key, so an Arabic reader needs no English fallback bundle', () => {
    const keys = (o: Record<string, unknown>, p = ''): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`]);
    const arKeys = new Set(keys(ar as Record<string, unknown>));
    const missing = keys(en as Record<string, unknown>).filter((k) => !arKeys.has(k));
    expect(missing).toEqual([]);
  });
});
