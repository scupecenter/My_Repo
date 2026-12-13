import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Six-gaps fix (migration 9655): static contract checks; mirror byte-identical, off by default. */
const root = join(__dirname, '..', '..', '..');
describe('migration 9655 contracts', () => {
  it('keeps the migration mirror byte-identical and off by default', () => {
    const a = readFileSync(join(root, 'apps/api/prisma/migrations/9655_main_constants_registry/migration.sql'), 'utf8');
    const b = readFileSync(join(root, 'db/sql/9655_main_constants_registry.sql'), 'utf8');
    expect(a).toBe(b);
    expect(a.endsWith('\n')).toBe(true);
    expect(a).not.toContain('DROP TABLE');
    expect(a).toContain("constants.fallbacks");
    expect(a).toContain("\"inventory_count\":265");
    expect(a).toContain("\"override\":false");
    expect(a).toContain("main_constants_json");
  });
});
