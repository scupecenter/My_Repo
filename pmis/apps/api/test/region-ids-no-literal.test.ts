import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Gap 32: a region id is checked against the regions table, not against the literal 1 to 7.
const read = (p: string) => readFileSync(join(__dirname, p), 'utf8');

describe('region ids are not hard-coded', () => {
  it('the dashboard curve and the capacity plan read the regions table', () => {
    const helper = read('../src/regions/region-id.ts');
    expect(helper).toContain('FROM regions WHERE id =');
    for (const f of ['../src/dashboard/progress-curve.service.ts', '../src/capacity/capacity.service.ts']) {
      const s = read(f);
      expect(s).toContain('requireRegionId');
      expect(s).not.toContain('[1-7]');
      expect(s).not.toContain('region_id is 1 to 7');
    }
    expect(read('../src/capacity/capacity.service.ts')).not.toMatch(/region_id: z\.number\(\)\.int\(\)\.min\(1\)\.max\(7\)/);
  });
  it('the capacity plan door checks the region against the regions table and the mirror is identical', () => {
    const sql = read('../../../db/sql/4182_capacity_region_ids.sql');
    expect(sql).toContain('FROM public.regions r WHERE r.id');
    expect(sql).not.toMatch(/'region_id'\)::numeric NOT BETWEEN 1 AND 7/);
    expect(read('../prisma/migrations/4182_capacity_region_ids/migration.sql')).toBe(sql);
  });
  it('the dashboard share link region is checked against the regions table and the mirror is identical', () => {
    const sql = read('../../../db/sql/4183_share_link_region_ids.sql');
    expect(sql).toContain('FROM public.regions r WHERE r.id');
    expect(sql).not.toContain('[1-7]');
    expect(read('../prisma/migrations/4183_share_link_region_ids/migration.sql')).toBe(sql);
  });
});
