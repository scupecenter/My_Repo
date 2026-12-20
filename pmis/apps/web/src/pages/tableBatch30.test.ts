import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Table batch 30: these screens render through StandardTable (shared search, column menu, CSV export and row look), no raw <table>, and are out of the raw-table baseline. Paths are relative to src/pages. */
const SCREENS: Record<string, string> = {
  'settings/CustomRegisters.tsx': 'custom-registers',
  'settings/IssueTaskMap.tsx': 'issue-task-map',
};

describe('table batch 30 uses StandardTable', () => {
  for (const [file, key] of Object.entries(SCREENS)) {
    it(file, () => {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).not.toMatch(/<table[\s>]/);
      expect(src).toContain(`screen="${key}"`);
    });
  }
  it('converted screens are out of the raw-table baseline', () => {
    const baseline = readFileSync(join(__dirname, '../components/rawTablesBaseline.json'), 'utf8');
    for (const file of Object.keys(SCREENS)) expect(baseline).not.toContain(`src/pages/${file}`);
  });
});
