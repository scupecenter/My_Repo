import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// E14 (table consolidation), the tracked metric: how many hand-written <table> elements the screens still have. The number may only go down: a screen that needs a table
// uses StandardTable (the one TableEngine over TanStack) or the wide tables (TableKit); there is no second plain table component. When you move one, lower RAW_TABLE_BASELINE
// and remove the screen from components/rawTablesBaseline.json in the same change.
const RAW_TABLE_BASELINE = 159; // measured 2026-12-23 over every .tsx under src on main 50d1afd7f9a6: 160 raw tables; JobRuns (registry panel, runs and Deployments) moved to StandardTable/TableEngine here (-1) = 159
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') && !p.endsWith('.test.tsx') ? [p] : []; });
const ALLOWED = ['components/TableKit.tsx', 'components/StandardTable.tsx', 'components/WideTable.tsx', 'components/TableStandard.tsx'];

describe('E14: raw tables in screens (the number only goes down)', () => {
  it('has no more hand-written <table> than the baseline, and the table components are the allowed place', () => {
    const files = walk('src').filter((p) => !ALLOWED.some((a) => p.endsWith(a)));
    const count = files.reduce((n, p) => n + (readFileSync(p, 'utf8').match(/<table[\s>]/g)?.length ?? 0), 0);
    expect(count).toBeLessThanOrEqual(RAW_TABLE_BASELINE);
    // one engine, no second plain table component beside it
    expect(files.some((p) => p.endsWith('components/DataTable.tsx'))).toBe(false);
    expect(readFileSync('src/components/TableEngine.tsx', 'utf8')).toContain('@tanstack/react-table');
    expect(readFileSync('src/components/StandardTable.tsx', 'utf8')).toContain('useTableEngine');
    // the two screens this batch moved draw every table through that engine
    const jobRuns = readFileSync('src/pages/logs/JobRuns.tsx', 'utf8');
    expect(jobRuns).not.toMatch(/<table[\s>]/);
    expect(jobRuns.match(/<StandardTable/g)).toHaveLength(3); // registry panel, JobRuns, Deployments
  });
});
