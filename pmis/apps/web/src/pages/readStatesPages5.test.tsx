import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// read-state coverage: every fixed screen tells a failed or running read from an empty list (audit 2026-12-04)
const pages: [string, string[]][] = [['src/pages/Messages.tsx', ['thread-missing-retry', 'threads-empty']], ['src/pages/Matrix.tsx', ['QueryError', 'mx-perm']], ['src/pages/FinanceHub.tsx', ['fh-error-retry', 'fh-loading']]];
describe('page read states 5', () => {
  it.each(pages)('%s', (f, needles) => {
    const s = readFileSync(f, 'utf8');
    for (const n of needles) expect(s).toContain(n);
  });
});
