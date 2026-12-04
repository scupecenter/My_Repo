import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Narrow screens (390px): wide tables scroll sideways inside their own box instead of pushing the page. */
describe('table scroll wrap', () => {
  for (const file of ['CustomFactorsSettings.tsx', 'SiteCompare.tsx']) {
    it(`${file}: every table sits in an overflow-x-auto box`, () => {
      const src = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
      const tables = (src.match(/<table\b/g) ?? []).length;
      const wrapped = (src.match(/<div className="overflow-x-auto">\s*<table\b/g) ?? []).length;
      expect(tables).toBeGreaterThan(0);
      expect(wrapped).toBe(tables);
    });
  }
});
