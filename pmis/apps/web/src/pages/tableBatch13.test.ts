import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Table batch 13: these screens render through StandardTable (phone cards, shared header and row look), no raw <table>. Paths are relative to src/pages. */
const SCREENS: Record<string, string> = {
  'ContractorPerformance.tsx': 'contractor-performance',
  'ContractorsReports.tsx': 'team-scope-mismatch',
  '../components/StageTimes.tsx': 'stage-times-ranking',
};

describe('table batch 13 uses StandardTable', () => {
  for (const [file, key] of Object.entries(SCREENS)) {
    it(file, () => {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).not.toMatch(/<table[\s>]/);
      expect(src).toContain(`screen="${key}"`);
    });
  }
});
