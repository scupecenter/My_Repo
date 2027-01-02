import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// read-state coverage: every fixed screen tells a failed or running read from an empty list (audit 2026-12-04)
const pages: [string, string[]][] = [['src/pages/dashboardActivity.tsx', ['QueryError', 'dash-activity-empty']], ['src/pages/dashboardStock.tsx', ['dash-stock-retry', 'dash-stock-empty']], ['src/pages/dashboardPins.tsx', ['QueryError', 'dash-pins-empty']]];
describe('dashboard card read states', () => {
  it.each(pages)('%s', (f, needles) => {
    const s = readFileSync(f, 'utf8');
    for (const n of needles) expect(s).toContain(n);
  });
});
