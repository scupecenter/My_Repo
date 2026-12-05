import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** I-3 stage 1 (migration 4207): the shape of the typed record relations, read from the migration itself (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4207_record_relations.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4207_record_relations/migration.sql'), 'utf8');

describe('4207 record relations', () => {
  it('is additive and mirrored', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|ALTER\s+TABLE\s+\w+\s+DROP/i);
  });
  it('creates the table with the three types as a CHECK and the three functions', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS record_relations/);
    for (const t of ['blocks', 'duplicates', 'relates']) expect(sql).toContain(`'${t}'`);
    for (const f of ['record_relations_of', 'record_relation_add', 'record_relation_remove']) expect(sql).toMatch(new RegExp(`FUNCTION ${f}\\(`));
  });
  it('keeps the door-table convention: definer owner, no PUBLIC, grant to the app role, no widening', () => {
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION/);
    expect(sql).toMatch(/OWNER TO pmis_definer/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION record_relations_of/i);
    expect(sql).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE|ALL)[^;]*TO\s+pmis_app/i);
  });
});
