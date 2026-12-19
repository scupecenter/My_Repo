import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Table batch 41: these screens render through StandardTable (phone cards, shared header and row look), no raw <table>. Paths are relative to src/pages. */
const SCREENS: Record<string, string> = {
  'dashboardScorecard.tsx': 'dashboard-scorecard',
  'logs/AuditLog.tsx': 'audit-diff',
};

describe('table batch 41 uses StandardTable', () => {
  for (const [file, key] of Object.entries(SCREENS)) {
    it(file, () => {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).not.toMatch(/<table[\s>]/);
      expect(src).toContain(`screen="${key}"`);
    });
  }
  it('logs/JobRuns.tsx (job runs and deployments)', () => {
    const src = readFileSync(join(__dirname, 'logs/JobRuns.tsx'), 'utf8');
    expect(src).not.toMatch(/<table[\s>]/);
    expect(src).toContain('screen="log-job-runs"');
    expect(src).toContain('screen="log-deployments"');
  });
});
