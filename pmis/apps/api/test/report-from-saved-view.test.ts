import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Six-gaps fix (migration 10980): static contract checks; mirror byte-identical, off by default. */
const root = join(__dirname, '..', '..', '..');
describe('migration 10980 contracts', () => {
  it('keeps the migration mirror byte-identical and off by default', () => {
    const a = readFileSync(join(root, 'apps/api/prisma/migrations/10980_report_from_saved_view/migration.sql'), 'utf8');
    const b = readFileSync(join(root, 'db/sql/10980_report_from_saved_view.sql'), 'utf8');
    expect(a).toBe(b);
    expect(a.endsWith('\n')).toBe(true);
    expect(a).not.toContain('DROP TABLE');
    expect(a).toContain("reports.from_saved_view");
    expect(a).toContain("\"enabled\":false");
    expect(a).toContain("report_design_from_view");
    expect(a).toContain("sv_get");
  });
});
