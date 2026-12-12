import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Six-gaps fix (migration 10970): static contract checks; mirror byte-identical, off by default. */
const root = join(__dirname, '..', '..', '..');
describe('migration 10970 contracts', () => {
  it('keeps the migration mirror byte-identical and off by default', () => {
    const a = readFileSync(join(root, 'apps/api/prisma/migrations/10970_label_drafts_score_schema/migration.sql'), 'utf8');
    const b = readFileSync(join(root, 'db/sql/10970_label_drafts_score_schema.sql'), 'utf8');
    expect(a).toBe(b);
    expect(a.endsWith('\n')).toBe(true);
    expect(a).not.toContain('DROP TABLE');
    expect(a).toContain("label_engine.drafts");
    expect(a).toContain("scoring_engine.schema_generation");
    expect(a).toContain("\"enabled\":false");
    expect(a).toContain("score_schema_propose");
    expect(a).toContain("label_draft_queue");
  });
});
