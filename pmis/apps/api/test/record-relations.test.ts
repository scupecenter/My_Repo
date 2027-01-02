import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** I-3 stage 1 (migration 4207): the shape of the typed record relations, read from the migration itself (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/202701021217_record_relations.sql'), 'utf8');
const sql8 = readFileSync(join(__dirname, '../../../db/sql/202701021218_blocked_by_open_warning.sql'), 'utf8');
const mirror8 = readFileSync(join(__dirname, '../prisma/migrations/202701021218_blocked_by_open_warning/migration.sql'), 'utf8');
const grants = readFileSync(join(__dirname, '../../../db/sql/app_grants.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/202701021217_record_relations/migration.sql'), 'utf8');

describe('4207 record relations', () => {
  it('is additive and mirrored', () => {
    expect(mirror).toBe(sql);
    expect(mirror8).toBe(sql8);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|ALTER\s+TABLE\s+\w+\s+DROP/i);
  });
  it('guards the relation_types key against the generic settings door', () => {
    expect(sql.match(/EXECUTE FUNCTION settings_guarded_keys\(\)/g)?.length).toBe(3);
    expect(sql).toContain("WHEN (NEW.key = 'registers.relation_types')");
  });
  it('creates the table (types are a catalogue in Settings, no CHECK) and the functions', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS record_relations/);
    expect(sql).not.toMatch(/relation_type\s+text NOT NULL CHECK/);
    for (const t of ['blocks', 'duplicates', 'relates']) expect(sql).toContain(`'${t}'`);
    expect(sql).toContain("'registers.relation_types'");
    for (const f of ['record_relation_types_json', 'admin_save_relation_types']) expect(sql).toMatch(new RegExp(`FUNCTION ${f}\\(`));
    for (const f of ['record_relations_of', 'record_relation_add', 'record_relation_remove']) expect(sql).toMatch(new RegExp(`FUNCTION ${f}\\(`));
  });
  it('keeps the door-table convention: definer owner, no PUBLIC, grant to the app role, no widening', () => {
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION/);
    expect(sql).toMatch(/OWNER TO pmis_definer/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION record_relation_types_json/i);
    expect(sql).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE|ALL)[^;]*TO\s+pmis_app/i);
    expect(sql).toMatch(/ALTER TABLE record_relations OWNER TO pmis_definer/);
    expect(grants).toMatch(/REVOKE ALL ON record_relations FROM (sham_app, )?pmis_app/);
    expect(sql).toMatch(/data_reset_plan/);
    expect(sql).toMatch(/data_reset_core/);
    expect(sql).toMatch(/'''record_relations'', ' || marker/);
  });
  it('4208 wraps the reviewer warnings once, never blocks, and only warns on a blocker still open', () => {
    expect(sql8).toMatch(/reg_warnings_pre_4208/);
    expect(sql8).toMatch(/'blocked_by_open'/);
    expect(sql8).toMatch(/state IN \('entry', 'in_review', 'in_approval'\)/);
    expect(sql8).not.toMatch(/wf_err/);
  });
});
