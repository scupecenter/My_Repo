import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '8602_unified_query_values', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '8602_unified_query_values.sql'), 'utf8');
const svc = readFileSync(join(__dirname, '..', 'src', 'search', 'search.service.ts'), 'utf8');

describe('migration 8602 (unified query values)', () => {
  it('is byte-identical to its mirror', () => expect(mig).toBe(mirror));
  it('adds the two keys with the limits the service reads and touches no table, policy or grant on data', () => {
    expect(mig).toContain('"unified_query.page_size", "kind": "int", "min": 10, "max": 50, "default": 25');
    expect(mig).toContain('"unified_query.show_snippets", "kind": "bool", "default": true');
    expect(mig).not.toMatch(/CREATE TABLE|CREATE POLICY|GRANT |ALTER TABLE/i);
  });
});

describe('search service paging and region filter (FT2-15)', () => {
  it('pages every group query and never reads regions around the filter', () => {
    const limits = svc.match(/LIMIT \$\{limit\}/g) ?? [];
    const paged = svc.match(/LIMIT \$\{limit\} OFFSET \$\{sc\.offset\}/g) ?? [];
    expect(limits.length).toBe(paged.length);
    expect(limits.length).toBeGreaterThanOrEqual(12);
    expect(svc.match(/this\.access\.regions\(/g)?.length).toBe(1); // only the narrowing helper reads them
  });
  it('leaves out the groups that have no region when a region is asked for', () => {
    expect((svc.match(/sc\.region !== null/g) ?? []).length).toBe(7); // people and contractors (exact and fuzzy path), warehouse items, knowledge base and wiki pages
  });
});
