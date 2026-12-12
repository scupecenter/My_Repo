import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** I-6 (migration 4219): the shape of the wider formulas, read from the migration itself (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4219_formula_breadth.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4219_formula_breadth/migration.sql'), 'utf8');

describe('4219 formula breadth', () => {
  it('is additive and mirrored, with no new table or trigger and no permission change (only read grants for the definer)', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|CREATE\s+(TABLE|TRIGGER)|ALTER\s+TABLE|INSERT\s+INTO\s+(permissions|roles)/i);
    expect(sql.match(/^GRANT .*$/gm)).toEqual(['GRANT SELECT ON register_records, register_links, register_fields TO pmis_definer;']);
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
  it('takes link parts and the text and date breadth, and checks loops across registers', () => {
    for (const x of ["'upper'", "'trim'", "'left'", "'right'", "'substr'", "'today'", "'year'", "'month'", "'day'", 'rcol_expr_refs', 'rcol_formula_refs', 'app_region_read']) expect(sql).toContain(x);
    expect(sql).toContain("reg_expr_eval(fm -> ''expr'', NEW.data, NEW.register_key)");
  });
});
