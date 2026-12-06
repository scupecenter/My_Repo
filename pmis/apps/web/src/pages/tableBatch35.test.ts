import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Table batch 35: these screens render through StandardTable (phone cards, shared header and row look), no raw <table>. Paths are relative to src/pages. */
const SCREENS: Array<[string, string]> = [
  ['WarehouseLogistics.tsx', 'warehouse-reorder'],
  ['WarehouseLogistics.tsx', 'warehouse-rma'],
];

describe('table batch 35 uses StandardTable', () => {
  for (const [file, key] of SCREENS) {
    it(`${file} ${key}`, () => {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).not.toMatch(/<table[\s>]/);
      expect(src).toContain(`screen="${key}"`);
    });
  }
});
