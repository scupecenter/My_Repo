import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyWarehouseLimits, resetWarehouseLimits, WAREHOUSE_LIMIT_DEFAULTS, WAREHOUSE_LIMIT_RANGES, warehouseLimit, type WarehouseLimitKey } from '../src/warehouse-limits/warehouse-limits';
import { warehouseLimitsPutSchema } from '../src/warehouse-limits/warehouse-limits.schema';

/** Contract 0.15.2774 (migration 2773): the warehouse limits. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2773_warehouse_limits', 'migration.sql'), 'utf8');
const keys = Object.keys(WAREHOUSE_LIMIT_DEFAULTS) as WarehouseLimitKey[];

describe('warehouse limits', () => {
  afterEach(() => resetWarehouseLimits());

  it('defaults are the former code values and the SQL defaults match the code', () => {
    expect(WAREHOUSE_LIMIT_DEFAULTS).toEqual({ list_cap: 500, flow_cap: 300 });
    const json = /d jsonb := '(\{[^']+\})'::jsonb/.exec(sql)![1]!;
    expect(JSON.parse(json)).toEqual(WAREHOUSE_LIMIT_DEFAULTS);
  });

  it('the SQL ranges match the code ranges', () => {
    for (const k of keys) {
      const [lo, hi] = WAREHOUSE_LIMIT_RANGES[k];
      const re = new RegExp(`(?:WHEN '${k}' THEN|ELSE) (\\d+)`, 'g');
      const found = [...sql.matchAll(re)].map((m) => Number(m[1]));
      expect(found, k).toContain(lo);
      expect(found, k).toContain(hi);
    }
  });

  it('reads the default until a value is applied, ignores a value out of range, and resets', () => {
    expect(warehouseLimit('list_cap')).toBe(500);
    expect(warehouseLimit('flow_cap')).toBe(300);
    applyWarehouseLimits({ list_cap: 1000, flow_cap: 10 });
    expect(warehouseLimit('list_cap')).toBe(1000);
    expect(warehouseLimit('flow_cap')).toBe(300);
    resetWarehouseLimits();
    expect(warehouseLimit('list_cap')).toBe(500);
  });

  it('the PUT body is strict: every key, whole numbers inside the range, a reason', () => {
    const ok = { reason: 'Because', list_cap: 500, flow_cap: 300 };
    expect(warehouseLimitsPutSchema.safeParse(ok).success).toBe(true);
    expect(warehouseLimitsPutSchema.safeParse({ ...ok, list_cap: 5001 }).success).toBe(false);
    expect(warehouseLimitsPutSchema.safeParse({ ...ok, flow_cap: 49 }).success).toBe(false);
    expect(warehouseLimitsPutSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    const noReason: Record<string, unknown> = { ...ok };
    delete noReason.reason;
    expect(warehouseLimitsPutSchema.safeParse(noReason).success).toBe(false);
  });
});
