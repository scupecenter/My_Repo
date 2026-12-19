import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Mirror fix: the db/sql file of migration 1167 carries the intended level_engine_overview name. */
const ROOT = join(__dirname, '..', '..', '..');

describe('1167 mirror name', () => {
  it('db/sql/1167_level_engine_overview.sql is byte-identical to the prisma migration', () => {
    const mig = readFileSync(join(ROOT, 'apps', 'api', 'prisma', 'migrations', '1167_level_engine_overview', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(ROOT, 'db', 'sql', '1167_level_engine_overview.sql'), 'utf8');
    expect(mirror).toBe(mig);
  });
  it('no leftover mirror file under the old 1166 name', () => {
    expect(existsSync(join(ROOT, 'db', 'sql', '1166_level_engine_overview.sql'))).toBe(false);
  });
});
