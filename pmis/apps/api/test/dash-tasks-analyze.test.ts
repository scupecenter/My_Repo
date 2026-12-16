import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Migration 4381 (carry of closed #251): dash_build_tasks ANALYZEs its temp table after the index, like dash_core does. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '4381_dash_tasks_analyze', 'migration.sql'), 'utf8');

describe('dash_build_tasks ANALYZE', () => {
  it('patches the current definition in place and ANALYZEs _dtask right after its index', () => {
    expect(sql).toContain("pg_get_functiondef('public.dash_build_tasks(date, text, boolean)'::regprocedure)");
    expect(sql).toContain('ANALYZE _dtask;');
    const idx = sql.indexOf('CREATE INDEX ON _dtask (phase, cls);');
    const an = sql.indexOf('ANALYZE _dtask;');
    expect(idx).toBeGreaterThan(-1);
    expect(an).toBeGreaterThan(idx);
    expect(sql.indexOf('END $$;')).toBeGreaterThan(an);
  });

  it('the db/sql mirror carries the same number and name and is byte-identical', () => {
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4381_dash_tasks_analyze.sql'), 'utf8');
    expect(mirror).toBe(sql);
  });
});
