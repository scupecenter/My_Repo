import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Table batch 10: these screens render through StandardTable (phone cards, shared header and row look), no raw <table>. */
const SCREENS: Record<string, string> = {
  'settings/MatrixCoverage.tsx': 'matrix-coverage',
  'settings/GecolHlcCounts.tsx': 'gecol-hlc-procurement',
};

describe('table batch 10 uses StandardTable', () => {
  for (const [file, key] of Object.entries(SCREENS)) {
    it(file, () => {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).not.toMatch(/<table[\s>]/);
      expect(src).toContain(`screen="${key}"`);
    });
  }
});
