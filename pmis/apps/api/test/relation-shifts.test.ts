import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** I-3 stage 3 (migration 4209): the shape of relation scheduling, read from the migration itself (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/202701021236_relation_shifts.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/202701021236_relation_shifts/migration.sql'), 'utf8');
const grants = readFileSync(join(__dirname, '../../../db/sql/app_grants.sql'), 'utf8');

describe('4209 relation shifts', () => {
  it('is additive, mirrored, adds one door table and only the guarded-key triggers of its setting', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|INSERT\s+INTO\s+(permissions|roles)/i);
    expect(sql.match(/CREATE TABLE/g)?.length).toBe(1);
    expect(sql.match(/EXECUTE FUNCTION settings_guarded_keys\(\)/g)?.length).toBe(3);
    expect(sql).toContain('ALTER TABLE public.relation_shift_proposals OWNER TO pmis_definer');
    expect(grants).toContain('REVOKE ALL ON relation_shift_proposals FROM pmis_app');
    expect(sql).toContain("'relation_shift_proposals'"); // data_reset_plan LOG row
  });
  it('is seeded off with no pair and writes only through the guarded door', () => {
    expect(sql).toContain("jsonb_build_object('version', 0, 'enabled', false, 'pairs', '[]'::jsonb)");
    expect(sql).toContain("calc_require_admin('admin.settings', true)");
    expect(sql).toContain('calc_require_reason(p_reason)');
    expect(sql).toContain("wf_err('precondition_failed')");
    expect(sql).toContain("'relation_scheduling_update'");
  });
  it('proposes only, never writes a record', () => {
    const run = sql.slice(sql.indexOf('FUNCTION relation_shifts_run'), sql.indexOf('FUNCTION relation_shift_proposals_json'));
    expect(run).not.toMatch(/UPDATE\s+public\.register_records|INSERT\s+INTO\s+public\.register_records/i);
    expect(run).toContain('relation_shift_proposals');
    expect(run).toContain('reg_entry_holders');
  });
  it('relation_shifts_run refuses a caller whose signed context is not the relation_shifts_run job (the grant to pmis_app stays)', () => {
    const run = sql.slice(sql.indexOf('FUNCTION relation_shifts_run'), sql.indexOf('FUNCTION relation_shift_proposals_json'));
    expect(run).toContain("IF public.app_ctx_get('job_name') IS DISTINCT FROM 'relation_shifts_run' THEN RAISE EXCEPTION");
    expect(run).not.toContain("->> 'job_name'");
    expect(run.indexOf("app_ctx_get('job_name')")).toBeLessThan(run.indexOf('relation_scheduling'));
    expect(sql).toContain("'relation_shifts_run()'");
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION %s TO pmis_app');
  });
  it('applies only a new entry version of the person who closes it', () => {
    expect(sql).toContain("n.state <> 'entry'");
    expect(sql).toContain('n.created_by IS DISTINCT FROM a');
  });
});
