import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** N-014: the Site Master grid and the Gantt and timeline views use text-xs (12px) at the least; the density option still shrinks the rows, not the text below that. */
describe('minimum text size', () => {
  it.each(['SiteMasterGrid.tsx', 'SiteGantt.tsx', 'SitesTimeline.tsx', 'RegisterViews.tsx'])('%s has no 9, 10 or 11px text', (f) => {
    expect(readFileSync(join(__dirname, '..', 'components', f), 'utf8')).not.toMatch(/text-\[(9|10|11)px\]/);
  });
});
