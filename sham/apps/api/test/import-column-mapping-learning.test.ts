import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Six-gaps fix (migration 10960): static contract checks; mirror byte-identical, off by default. */
const root = join(__dirname, '..', '..', '..');
describe('migration 10960 contracts', () => {
  it('keeps the migration mirror byte-identical and off by default', () => {
    const a = readFileSync(join(root, 'apps/api/prisma/migrations/10960_import_column_mapping_learning/migration.sql'), 'utf8');
    const b = readFileSync(join(root, 'db/sql/10960_import_column_mapping_learning.sql'), 'utf8');
    expect(a).toBe(b);
    expect(a.endsWith('\n')).toBe(true);
    expect(a).not.toContain('DROP TABLE');
    expect(a).toContain("engines.import_learning");
    expect(a).toContain("\"enabled\":false");
    expect(a).toContain("import_mapping_suggest");
    expect(a).toContain("min_confirmations");
  });
});
