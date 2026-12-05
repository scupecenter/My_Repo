import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** G9 (migration 4218): the shape of the analysis group for STA / ST orders, read from the migration itself (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4218_team_scope_analysis.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4218_team_scope_analysis/migration.sql'), 'utf8');

describe('4218 analysis group', () => {
  it('is mirrored, widens both CHECKs to CW, TE and AN, and creates nothing else', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain("CHECK (func_groups <@ ARRAY['CW', 'TE', 'AN']::text[])");
    expect(sql).toContain("CHECK (func_group IN ('CW', 'TE', 'AN'))");
    expect(sql).not.toMatch(/DROP\s+TABLE|CREATE\s+TABLE|CREATE\s+TRIGGER|INSERT\s+INTO\s+(permissions|roles)/i);
  });
  it('seeds ANALYSIS inactive and the STA / ST group rows, idempotently', () => {
    expect(sql).toContain("'ANALYSIS', 'Analysis (STA/ST)'");
    expect(sql).toContain("false, 90, ARRAY['AN']");
    expect(sql).toContain("s.scope IN ('STA', 'ST')");
    expect(sql).toContain('WHERE NOT EXISTS (SELECT 1 FROM team_specializations WHERE code = \'ANALYSIS\')');
    expect(sql).toContain('ON CONFLICT DO NOTHING');
  });
  it('patches the three functions in place and keeps the no-team path', () => {
    for (const f of ['admin_save_team_scope_match(jsonb,text,integer)', 'team_scope_match_json()', 'team_scope_problem(text,uuid)']) expect(sql).toContain(`pg_get_functiondef('public.${f}'::regprocedure)`);
    expect(sql).toContain('analysis specialization');
    expect(sql).not.toMatch(/p_team IS NULL/);
  });
});
