import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Table batch 16: these screens render through StandardTable (phone cards, shared header and row look), no raw <table>. Paths are relative to src/pages. */
const SCREENS: Record<string, string> = {
  'AsBuiltItems.tsx': 'as-built-items',
  'Reconciliation.tsx': 'master-import-runs',
  'Templates.tsx': 'import-batches',
};

/** These files keep another raw table (diffs grid, templates registry), so only the converted table is checked. */
const OTHER_TABLES = new Set(['Reconciliation.tsx', 'Templates.tsx']);

describe('table batch 16 uses StandardTable', () => {
  for (const [file, key] of Object.entries(SCREENS)) {
    it(file, () => {
      const src = readFileSync(join(__dirname, file), 'utf8');
      if (!OTHER_TABLES.has(file)) expect(src).not.toMatch(/<table[\s>]/);
      expect(src).toContain(`screen="${key}"`);
    });
  }
});
