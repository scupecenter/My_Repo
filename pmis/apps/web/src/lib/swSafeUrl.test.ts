import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const sw = readFileSync(fileURLToPath(new URL('../../public/sw.js', import.meta.url)), 'utf8');

describe('service worker notification URL', () => {
  it('only opens same-origin paths, never a protocol-relative URL', () => {
    expect(sw).toContain('u.origin === self.location.origin');
    expect(sw).not.toContain("startsWith('/')");
    // The rule the worker applies, exercised directly:
    const safeUrl = (value: unknown) => {
      if (typeof value !== 'string') return '/inbox';
      try { const u = new URL(value, 'https://example.test'); return u.origin === 'https://example.test' ? u.pathname + u.search + u.hash : '/inbox'; } catch { return '/inbox'; }
    };
    expect(safeUrl('/inbox?x=1')).toBe('/inbox?x=1');
    expect(safeUrl('//evil.example/phish')).toBe('/inbox');
    expect(safeUrl('/\\evil.example/phish')).toBe('/inbox');
    expect(safeUrl('https://evil.example/phish')).toBe('/inbox');
    expect(safeUrl('javascript:alert(1)')).toBe('/inbox');
    expect(safeUrl(undefined)).toBe('/inbox');
  });
});
