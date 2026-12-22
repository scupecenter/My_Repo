import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import baseline from './rawTablesBaseline.json';

// E14: the tracked metric. Lists of records are drawn by the table components (WideTable, RegisterGrid, DocumentsGrid, SiteMasterGrid, over
// TableKit, StandardTable, TableStandard, SitesWideTable, TaskGrid). Raw table elements elsewhere may only go down: a new one fails here,
// and a converted one is removed from rawTablesBaseline.json in the same change. The count is printed so a run shows the progress.
const TABLE_COMPONENTS = new Set(['WideTable', 'RegisterGrid', 'DocumentsGrid', 'SiteMasterGrid', 'Table', 'DataTable']);

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx') && !p.includes('.test.')) out.push(p);
  }
  return out;
}

function rawTables(): Record<string, number> {
  const found: Record<string, number> = {};
  for (const f of walk('src')) {
    const base = f.split('/').pop()!.replace(/\.tsx$/, '');
    if (TABLE_COMPONENTS.has(base)) continue;
    const n = (readFileSync(f, 'utf8').match(/<table[\s>]/g) ?? []).length;
    if (n > 0) found[f.split('\\').join('/')] = n;
  }
  return found;
}

describe('raw table elements only go down', () => {
  const found = rawTables();
  const files = Object.keys(found).length;
  const total = Object.values(found).reduce((a, b) => a + b, 0);
  it(`reports the metric (${files} screens, ${total} raw tables, 6 table components)`, () => {
    expect(files).toBeLessThanOrEqual(Object.keys(baseline).length);
  });
  it('no screen gains a raw table', () => {
    const base = baseline as Record<string, number>;
    const grew = Object.entries(found).filter(([f, n]) => n > (base[f] ?? 0)).map(([f]) => f);
    expect(grew, 'use WideTable or a register grid instead of a new raw table; or lower the baseline when converting').toEqual([]);
  });
  it('the baseline holds no screen that no longer has a raw table', () => {
    const gone = Object.keys(baseline).filter((f) => !(f in found));
    expect(gone, 'remove the converted screen from rawTablesBaseline.json').toEqual([]);
  });
});
