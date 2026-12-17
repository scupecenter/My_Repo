import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every migration folder has its byte-mirror in db/sql (the file a server applies instead of the migration). Presence is checked for all; the one
 * mirror this pins byte-for-byte is 421_section_ar.sql (the legacy N-1 mirror of migration 0422_section_ar, already on main; no duplicate 0422_ copy). Exemptions, decided:
 * 0001_init has no mirror by design (the mirror series starts at 001_audit_append_only), and four legacy mirrors sit under a drifted name
 * (the #1975 check gates only added files): 107_dashboard_settings.sql mirrors 0108_f20_dashboard_settings, 545_name_ar.sql mirrors
 * 0546_name_ar_backfill, 1092_party_type_map.sql mirrors 1092_party_type_map_settings, 1093_scope_flags.sql mirrors 1093_scope_flags_settings.
 */
const MIGRATIONS = join(__dirname, '..', 'prisma', 'migrations');
const MIRRORS = join(__dirname, '..', '..', '..', 'db', 'sql');
/** Migration folder -> the mirror file that stands for it when its name is not the migration's own. */
const DRIFTED: Record<string, string> = {
  '0001_init': '',
  '0108_f20_dashboard_settings': '107_dashboard_settings.sql',
  '0546_name_ar_backfill': '545_name_ar.sql',
  '1092_party_type_map_settings': '1092_party_type_map.sql',
  '1093_scope_flags_settings': '1093_scope_flags.sql',
};

describe('db/sql mirrors', () => {
  it('every migration folder has a mirror file (by its own name, or the documented drifted one)', () => {
    const mirrors = new Set(readdirSync(MIRRORS));
    const missing: string[] = [];
    for (const d of readdirSync(MIGRATIONS).filter((x) => /^\d{4,}_/.test(x))) {
      const name = d.replace(/^\d{4,}_/, '');
      if (d in DRIFTED) {
        const alt = DRIFTED[d];
        if (alt !== '' && !mirrors.has(alt)) missing.push(`${d} (drifted mirror ${alt} is gone)`);
        continue;
      }
      if (![...mirrors].some((f) => f.endsWith(`_${name}.sql`))) missing.push(d);
    }
    expect(missing).toEqual([]);
  });

  it('421_section_ar.sql is byte-identical to migration 0422', () => {
    expect(readFileSync(join(MIRRORS, '421_section_ar.sql'), 'utf8'))
      .toBe(readFileSync(join(MIGRATIONS, '0422_section_ar', 'migration.sql'), 'utf8'));
  });
});
