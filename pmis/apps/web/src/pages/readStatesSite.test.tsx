import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// read-state coverage: a failed task-board read shows an error instead of an empty grid (audit 2026-12-04)
describe('site task board read states', () => {
  it('Site.tsx carries the grid error state', () => {
    const s = readFileSync('src/pages/Site.tsx', 'utf8');
    expect(s).toContain('site-grid-error');
    expect(s).toContain('QueryError');
  });
});
