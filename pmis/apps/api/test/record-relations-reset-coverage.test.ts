import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** 9475: data reset coverage of the relations tables (text-level: the migration only acts when the tables exist, so it is safe on main without the stack). */
const root = join(__dirname, '..');
const sql = readFileSync(join(root, '../../db/sql/9475_record_relations_reset_coverage.sql'), 'utf8');
const mirror = readFileSync(join(root, 'prisma/migrations/9475_record_relations_reset_coverage/migration.sql'), 'utf8');
const grants = readFileSync(join(root, '../../db/sql/app_grants.sql'), 'utf8');
const doc = readFileSync(join(root, '../../docs/ops/data-reset.md'), 'utf8');

describe('relations reset coverage (9475)', () => {
  it('the two copies are identical', () => {
    expect(mirror).toBe(sql);
  });
  it('each step runs only when its table exists', () => {
    expect(sql).toContain("to_regclass('public.record_relations') IS NOT NULL");
    expect(sql).toContain("to_regclass('public.relation_shift_proposals') IS NOT NULL");
  });
  it('the plan patches are exactly-one-hit and idempotent', () => {
    expect(sql).toContain("position('''record_relations''' IN def) = 0");
    expect(sql).toContain("position('''relation_shift_proposals''' IN def) = 0");
    expect(sql).toContain('IF hits <> 1 THEN RAISE EXCEPTION');
    expect(sql.match(/IF hits <> 1 THEN RAISE EXCEPTION/g)?.length).toBe(2);
  });
  it('record_relations gets a place in the delete order of data_reset_core', () => {
    expect(sql).toContain("pronamespace = 'public'::regnamespace");
    expect(sql).toContain("position('''record_relations'',' IN def) = 0");
  });
  it('the application role names both roles in the REVOKE and the doc rows exist', () => {
    expect(grants).toMatch(/REVOKE ALL ON public\.record_relations FROM sham_app, pmis_app/);
    expect(grants).toMatch(/REVOKE ALL ON public\.relation_shift_proposals FROM sham_app, pmis_app/);
    expect(doc).toMatch(/^\| record_relations \|/m);
    expect(doc).toMatch(/^\| relation_shift_proposals \| KEEP \|/m);
  });
});
