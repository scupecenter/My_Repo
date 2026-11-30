import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Table batch 17: these screens render through StandardTable (phone cards, shared header and row look), no raw <table>. Paths are relative to src/pages. */
const SCREENS: Record<string, string> = {
  'settings/Lists.tsx': 'lists',
};

const OTHER_TABLES = new Set(['settings/Lists.tsx']); // the values grid of a list stays a raw table

describe('table batch 17 uses StandardTable', () => {
  for (const [file, key] of Object.entries(SCREENS)) {
    it(file, () => {
      const src = readFileSync(join(__dirname, file), 'utf8');
      if (!OTHER_TABLES.has(file)) expect(src).not.toMatch(/<table[\s>]/);
      expect(src).toContain(`screen="${key}"`);
    });
  }
});
