import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** LNK-20 (migration 4580): the mirror is byte-identical and the migration only adds. Source text only, no database needed. */
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021352_custom_field_link_type', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '202701021352_custom_field_link_type.sql'), 'utf8');
const base = readFileSync(join(root, 'db', 'sql', '056_p5_register_framework.sql'), 'utf8');
const door = readFileSync(join(root, 'db', 'sql', '404_custom_fields_door.sql'), 'utf8');

describe('migration 4580 custom field link type', () => {
  it('has a byte-identical db/sql mirror', () => expect(mirror).toBe(mig));
  it('adds the enum value and nothing is dropped', () => {
    expect(mig).toContain(`ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'link'`);
    expect(mig).not.toMatch(/DROP (TABLE|COLUMN|FUNCTION)/i);
  });
  it('patches the base functions by anchors that exist in their source', () => {
    expect(base).toContain("    WHEN 'file' THEN\n");
    expect(door).toContain("'min_length','max_length','pattern')");
    expect(door).toContain("  lv := p_input -> 'list_values';\n");
    expect(mig).toContain('RAISE EXCEPTION \'custom_check_value: the file branch was not found\'');
    expect(mig).toContain('RAISE EXCEPTION \'admin_save_field: the validation keys anchor was not found\'');
  });
  it('checks the three targets and the label function runs with the caller rights', () => {
    for (const t of ["'site'", "'task'", "'record'"]) expect(mig).toContain(`WHEN ${t} THEN`);
    expect(mig).toContain('SECURITY INVOKER');
  });
  it('the Prisma enum carries the value', () => {
    expect(readFileSync(join(__dirname, '..', 'prisma', 'schema.prisma'), 'utf8')).toMatch(/enum FieldDataType \{[^}]*\blink\b/);
  });
});

describe('LNK-20 lookup by number and import', () => {
  const imp = readFileSync(join(__dirname, '..', 'src', 'templates', 'import.service.ts'), 'utf8');
  it('the migration resolves site, SITE:TASK and record number, never guesses', () => {
    expect(mig).toContain('CREATE OR REPLACE FUNCTION custom_link_resolve');
    expect(mig).toContain('CASE WHEN n = 1 THEN r END');
    expect(mig).toContain("'number_field'");
  });
  it('the import resolves link cells with the same function and reports link_not_found', () => {
    expect(imp).toContain('private async resolveLinks');
    expect(imp).toContain('custom_link_resolve(');
    expect(imp).toContain("code: 'link_not_found'");
    expect(imp).toContain("await this.resolveLinks(rows as ParsedRow[], cols)");
  });
});
