import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Six-gaps fix (migration 10950): static contract checks; mirror byte-identical, off by default. */
const root = join(__dirname, '..', '..', '..');
describe('migration 10950 contracts', () => {
  it('keeps the migration mirror byte-identical and off by default', () => {
    const a = readFileSync(join(root, 'apps/api/prisma/migrations/10950_rules_registry_write_door/migration.sql'), 'utf8');
    const b = readFileSync(join(root, 'db/sql/10950_rules_registry_write_door.sql'), 'utf8');
    expect(a).toBe(b);
    expect(a.endsWith('\n')).toBe(true);
    expect(a).not.toContain('DROP TABLE');
    expect(a).toContain("rules_registry.write");
    expect(a).toContain("\"enabled\":false");
    expect(a).toContain("rules_write");
    expect(a).toContain("editor_required");
  });
});
