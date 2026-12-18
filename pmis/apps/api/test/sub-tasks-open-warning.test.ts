import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** I-3 stage 2 (migration 6003): the shape of the sub_tasks_open warning, read from the migration itself (no database), as 4208 is tested. */
const sql = readFileSync(join(__dirname, '../../../db/sql/6003_sub_tasks_open_warning.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/6003_sub_tasks_open_warning/migration.sql'), 'utf8');

describe('6003 sub-tasks open warning', () => {
  it('is mirrored and additive', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|CREATE\s+TABLE|ALTER\s+TABLE/i);
  });
  it('warns only for a record in review or approval, counts the sub-tasks that are not done and not removed', () => {
    expect(sql).toContain("r.state NOT IN ('in_review', 'in_approval')");
    expect(sql).toContain("s.parent_kind = 'record'");
    expect(sql).toContain('s.removed_at IS NULL AND s.state <> \'done\'');
    expect(sql).toContain("'code', 'sub_tasks_open'");
  });
  it('never blocks and respects the record region', () => {
    expect(sql).toContain('app_region_read(r.is_global, r.region_id)');
    expect(sql).not.toMatch(/wf_err|RAISE EXCEPTION/);
  });
  it('wraps the reviewer warnings once and keeps the door-function convention', () => {
    expect(sql).toMatch(/reg_warnings_pre_6003/);
    expect(sql).toContain("IF to_regprocedure('public.reg_warnings_pre_6003(uuid)') IS NULL");
    expect(sql).toContain('OWNER TO pmis_definer');
    expect(sql).toContain('REVOKE ALL ON FUNCTION %s FROM PUBLIC');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION reg_warnings(uuid) TO pmis_app');
  });
});
