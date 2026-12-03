import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// read-state coverage: every fixed screen tells a failed or running read from an empty list (audit 2026-12-04)
const pages: [string, string[]][] = [['src/pages/Reconciliation.tsx', ['diffs.isError', 'mi-no-diffs']], ['src/pages/UserDetail.tsx', ['QueryError', 'user-missing']], ['src/pages/Site.tsx', ['site-error-retry']]];
describe('page read states 4', () => {
  it.each(pages)('%s', (f, needles) => {
    const s = readFileSync(f, 'utf8');
    for (const n of needles) expect(s).toContain(n);
  });
});
