import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Narrow screens (390px): wide tables scroll sideways inside their own box instead of pushing the page. */
describe('table scroll wrap', () => {
  for (const file of ['CustomFactorsSettings.tsx', 'SiteCompare.tsx']) {
    it(`${file}: every table sits in an overflow-x-auto box`, () => {
      const src = readFileSync(`src/components/${file}`, 'utf8');
      const tables = (src.match(/<table\b/g) ?? []).length;
      const wrapped = (src.match(/<div className="overflow-x-auto">\s*<table\b/g) ?? []).length;
      // A table drawn by StandardTable already sits in its own overflow-x-auto box (StandardTable.tsx), so a screen on it has no raw table.
      const standard = (src.match(/<StandardTable\b/g) ?? []).length;
      expect(tables + standard).toBeGreaterThan(0);
      expect(wrapped).toBe(tables);
    });
  }
});
