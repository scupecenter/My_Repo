import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** I-6 (migration 4219): the shape of the wider formulas, read from the migration itself (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4219_formula_breadth.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4219_formula_breadth/migration.sql'), 'utf8');

describe('4219 formula breadth', () => {
  it('is additive and mirrored, with no table, trigger, grant or permission change', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|CREATE\s+(TABLE|TRIGGER)|ALTER\s+TABLE|INSERT\s+INTO\s+(permissions|roles)/i);
  });
  it('keeps the 0954 names the trigger and the back-fill call', () => {
    expect(sql).toContain('FUNCTION reg_expr_eval(p_node jsonb, p_data jsonb) RETURNS numeric');
    expect(sql).toContain('FUNCTION rcol_check_expr(p_register text, p_node jsonb, p_path text) RETURNS void');
  });
  it('knows the new operations and types', () => {
    for (const op of ['days_between', 'date_part', 'len', 'add_days', 'concat', 'lower', "'eq'", "'and'", "'not'", "'if'", 'abs']) expect(sql).toContain(op);
    expect(sql).toContain("'type_mismatch'");
    expect(sql).toContain('The result of a computed column is a number.');
  });
  it('refuses a loop and a deep chain, and computes in the order of depth', () => {
    expect(sql).toContain("'cycle'");
    expect(sql).toContain("'too_deep'");
    expect(sql).toContain('ORDER BY public.rcol_chain_depth(x.register_key, x.code)');
  });
  it('patches in place with every step checked', () => {
    expect(sql.match(/changed nothing/g)?.length).toBe(2);
    expect(sql).toContain('expected 2 formula checks');
  });
  it('leaves cross-register inputs out (I-2)', () => {
    expect(sql).not.toMatch(/register_records[^;]{0,80}register_key\s*=\s*p_node/);
  });
});
