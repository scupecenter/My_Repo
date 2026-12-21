/**
 * Single-source guard (isolated test 2026-12-12, duplication item): one report library, one OData door.
 * The ready catalogue + run engine live in reports/reports.service.ts; library organisation
 * (folders/tags) in reports/report-library.service.ts; sources/favourites/recent are a consumer
 * (exports/report-sources.service.ts) and must never grow back into a second ReportLibraryService.
 * OData has one controller (bi/bi-odata.controller.ts); PMO datasets are a dataset-source consumer.
 * This test fails if a second implementation of either appears in the API source tree.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = join(__dirname, '..', 'src');
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);
}

describe('report library / OData single source', () => {
  const files = walk(src);
  const text = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));

  it('at most one ReportLibraryService class exists', () => {
    const hits = files.filter((f) => /export class ReportLibraryService\b/.test(text.get(f)!));
    expect(hits.length).toBeLessThanOrEqual(1);
  });

  it('no second library service under exports/', () => {
    expect(existsSync(join(src, 'exports', 'report-library.service.ts'))).toBe(false);
  });

  it('at most one controller serves the bi/odata routes', () => {
    const hits = files.filter((f) => /@Controller\('bi\/odata'\)|@Get\('odata/.test(text.get(f)!));
    expect(hits.length).toBeLessThanOrEqual(1);
  });
});
