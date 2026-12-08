import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DISPLAY_NUMBERS_DEFAULTS, NA_LABEL_MAX } from '../src/display-numbers/display-numbers';
import { displayNumbersPutSchema } from '../src/display-numbers/display-numbers.schema';

/** Settings deep review item 22 (migration 4732): the organization number format. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '4732_display_numbers', 'migration.sql'), 'utf8');

describe('display numbers', () => {
  it('defaults are the former screen behavior and the SQL defaults match the code', () => {
    expect(DISPLAY_NUMBERS_DEFAULTS).toEqual({ grouping: true, arabic_digits: false, na_label: '' });
    const json = /d jsonb := '(\{[^']+\})'::jsonb/.exec(sql)![1]!;
    expect(JSON.parse(json)).toEqual(DISPLAY_NUMBERS_DEFAULTS);
  });

  it('the setting key is display.numbers and both doors are definer functions granted to the app role', () => {
    expect(sql).toContain("WHERE key = 'display.numbers'");
    expect(sql).toContain("'display_numbers_json()', 'admin_save_display_numbers(jsonb,text,integer)'");
    expect(sql).toContain('ALTER FUNCTION %s OWNER TO pmis_definer');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION %s TO pmis_app');
    expect(sql).toContain("log_audit_write('display_numbers_update', 'setting', 'display.numbers'");
  });

  it('the PUT body is strict: both switches, the not-available word within the limit, a reason', () => {
    const ok = { reason: 'Because', grouping: true, arabic_digits: false, na_label: '' };
    expect(displayNumbersPutSchema.safeParse(ok).success).toBe(true);
    expect(displayNumbersPutSchema.safeParse({ ...ok, grouping: 'yes' }).success).toBe(false);
    expect(displayNumbersPutSchema.safeParse({ ...ok, na_label: 'x'.repeat(NA_LABEL_MAX + 1) }).success).toBe(false);
    expect(displayNumbersPutSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { reason: _r, ...noReason } = ok;
    expect(displayNumbersPutSchema.safeParse(noReason).success).toBe(false);
  });
});
