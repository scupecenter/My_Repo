import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// E14 (table consolidation), the tracked metric: how many hand-written <table> elements the screens still have. The number may only go down: a screen that needs a table
// uses DataTable (plain), StandardTable (a detail-page table with search, export and column prefs) or the wide tables (TableKit). When you move one, lower RAW_TABLE_BASELINE.
export const RAW_TABLE_BASELINE = 83; // measured when E14 started the move (125 before the first batch); re-measured at the top of the SL-11 stack (66 to 81: raw tables came in with the screens merged into the stack since the batches were written)
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') && !p.endsWith('.test.tsx') ? [p] : []; });
const ALLOWED = ['components/DataTable.tsx', 'components/TableKit.tsx', 'components/StandardTable.tsx', 'components/WideTable.tsx', 'components/TableStandard.tsx',
  // Technical reasons, not a choice: the rows of the data quality screen each have their own cells (no shared columns), and the task row is a table turned on its side (two header rows, one column per task).
  'pages/settings/DataQuality.tsx', 'components/TaskRow.tsx'];

describe('E14: raw tables in screens (the number only goes down)', () => {
  it('has no more hand-written <table> than the baseline, and the table components are the allowed place', () => {
    const files = walk('src').filter((p) => !ALLOWED.some((a) => p.endsWith(a)));
    const count = files.reduce((n, p) => n + (readFileSync(p, 'utf8').match(/<table[\s>]/g)?.length ?? 0), 0);
    expect(count).toBeLessThanOrEqual(RAW_TABLE_BASELINE);
    expect(readFileSync('src/components/DataTable.tsx', 'utf8')).toContain('<table');
  });
});
