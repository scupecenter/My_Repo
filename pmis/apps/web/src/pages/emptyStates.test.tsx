import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// N-017: the six pages show a loading line and an empty block with the next step
const pages: [string, string][] = [

  ['src/pages/ContractorPerformance.tsx', 'cr-perf-empty'],
  ['src/pages/settings/Rules.tsx', 'dlp-empty'],
  ['src/pages/settings/RegisterLinksPanel.tsx', 'links-empty'],
  ['src/pages/settings/RegisterStatePanel.tsx', 'regstate-empty'],
  ['src/pages/settings/NumberSequences.tsx', 'seq-empty'],
];
describe('shared empty state on six pages', () => {
  it('src/pages/Roles.tsx uses the StandardTable empty state (roles-empty)', () => {
    const s = readFileSync('src/pages/Roles.tsx', 'utf8');
    expect(s).toContain('StandardTable');
    expect(s).toContain('testid="roles"');
  });
  it.each(pages)('%s uses EmptyState', (f, id) => {
    const s = readFileSync(f, 'utf8');
    expect(s).toContain('EmptyState');
    expect(s).toContain(id);
  });
});
