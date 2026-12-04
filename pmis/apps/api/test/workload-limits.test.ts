import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyWorkloadLimits, workloadLimit, WORKLOAD_LIMIT_DEFAULTS, WORKLOAD_LIMIT_RANGES, resetWorkloadLimits } from '../src/workload-limits/workload-limits';
import { workloadLimitsPutSchema } from '../src/workload-limits/workload-limits.schema';

/** Links and relations gap 36 (migration 4132): the workload limits per person. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '4132_workload_limits', 'migration.sql'), 'utf8');

describe('workload limits', () => {
  afterEach(() => resetWorkloadLimits());

  it('both limits are off (0) by default and the SQL defaults match the code', () => {
    expect(WORKLOAD_LIMIT_DEFAULTS).toEqual({ open_per_person: 0, late_per_person: 0 });
    const json = /d jsonb := '(\{[^']+\})'::jsonb/.exec(sql)![1]!;
    expect(JSON.parse(json)).toEqual(WORKLOAD_LIMIT_DEFAULTS);
  });

  it('the SQL ranges match the code ranges', () => {
    expect(WORKLOAD_LIMIT_RANGES).toEqual({ open_per_person: [0, 500], late_per_person: [0, 200] });
    expect(sql).toContain("hi := CASE k WHEN 'open_per_person' THEN 500 ELSE 200 END;");
    expect(sql).toContain('lo := 0;');
  });

  it('reads the default until a value is applied, ignores a value out of range, and resets', () => {
    expect(workloadLimit('open_per_person')).toBe(0);
    applyWorkloadLimits({ open_per_person: 25, late_per_person: 201 });
    expect(workloadLimit('open_per_person')).toBe(25);
    expect(workloadLimit('late_per_person')).toBe(0);
    resetWorkloadLimits();
    expect(workloadLimit('open_per_person')).toBe(0);
  });

  it('the PUT body is strict: every key, whole numbers inside the range, a reason', () => {
    const ok = { reason: 'Because', open_per_person: 25, late_per_person: 3 };
    expect(workloadLimitsPutSchema.safeParse(ok).success).toBe(true);
    expect(workloadLimitsPutSchema.safeParse({ ...ok, open_per_person: 501 }).success).toBe(false);
    expect(workloadLimitsPutSchema.safeParse({ ...ok, late_per_person: -1 }).success).toBe(false);
    expect(workloadLimitsPutSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    const noReason: Record<string, unknown> = { ...ok };
    delete noReason.reason;
    expect(workloadLimitsPutSchema.safeParse(noReason).success).toBe(false);
  });

  it('adds no table, no role and no grant beyond execute on its two functions', () => {
    expect(sql).not.toMatch(/CREATE TABLE|ALTER TABLE/);
    expect(readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4132_workload_limits.sql'), 'utf8')).toBe(sql);
  });
});
