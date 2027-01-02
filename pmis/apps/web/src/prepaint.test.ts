import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** UI/UX item 140: the saved locale/theme paint before first paint, with no English/LTR/light flash. */
const script = readFileSync('public/prepaint.js', 'utf8');
const run = () => { new Function(script)(); };

afterEach(() => {
  localStorage.clear();
  document.documentElement.lang = 'en';
  document.documentElement.dir = 'ltr';
  document.documentElement.removeAttribute('data-theme');
  vi.unstubAllGlobals();
});

describe('prepaint locale and theme', () => {
  it('index.html loads the external prepaint script synchronously in head (CSP script-src self)', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('<script src="/prepaint.js"></script>');
    expect(html.indexOf('/prepaint.js')).toBeLessThan(html.indexOf('/src/main.tsx'));
  });

  it('Arabic + dark paint immediately', () => {
    localStorage.setItem('workspace.locale', 'ar');
    localStorage.setItem('workspace.theme', 'dark');
    run();
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('English + light keep the defaults and clear a stale dark attribute', () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    run();
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('follow-device reads prefers-color-scheme', () => {
    localStorage.setItem('workspace.theme.system', '1');
    localStorage.setItem('workspace.theme', 'light');
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    run();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
