import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { erpAuthHeader, erpItemsUrl, parseErpItems } from '../src/erp-sync/erp-sync.providers';
import { erpRunSchema } from '../src/erp-sync/erp-sync.schema';

/** FT-34 (migration 7231): the ERP sync, off by default. Pure checks, no database, no network. */
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '7231_erp_sync', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '7231_erp_sync.sql'), 'utf8');
const catalogue = JSON.parse(/SELECT '(\[[\s\S]*?\])'::jsonb/.exec(mig)![1]!) as { group: string; key: string; kind: string; min?: number; max?: number; default: unknown }[];

describe('erp sync', () => {
  it('the migration and its mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the erp catalogue group has the three keys, off by default', () => {
    const by = Object.fromEntries(catalogue.filter((c) => c.group === 'erp').map((c) => [c.key, c]));
    expect(Object.keys(by).sort()).toEqual(['erp.enabled', 'erp.max_items_per_run', 'erp.sync_interval_minutes']);
    expect(by['erp.enabled']).toMatchObject({ kind: 'bool', default: false });
    expect([by['erp.sync_interval_minutes']!.min, by['erp.sync_interval_minutes']!.max, by['erp.sync_interval_minutes']!.default]).toEqual([5, 1440, 60]);
    expect([by['erp.max_items_per_run']!.min, by['erp.max_items_per_run']!.max, by['erp.max_items_per_run']!.default]).toEqual([1, 500, 100]);
    expect(catalogue.filter((c) => c.group === 'timing')).toHaveLength(4);
  });

  it('adds no trigger, no role and no permission key; the doors are definer-owned and closed to PUBLIC', () => {
    expect(mig).not.toMatch(/CREATE TRIGGER/i);
    expect(mig).not.toMatch(/CREATE ROLE/i);
    expect(mig).toMatch(/OWNER TO pmis_definer/);
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION %s FROM PUBLIC/);
    expect(mig).toMatch(/GRANT EXECUTE ON FUNCTION %s TO pmis_app/);
    expect(mig).toContain("calc_require_admin('admin.settings', false)");
  });

  it('registers the mirror with the data reset, the site_weather decision of 5067', () => {
    expect(mig).toContain("(''erp_items'', ''delete'', ''sites''");
    expect(mig).toContain('GRANT SELECT, DELETE ON public.erp_items TO pmis_reset_owner');
  });

  it('the items URL is https only and carries the limit', () => {
    expect(erpItemsUrl('https://erp.acme.example/', 100)).toBe('https://erp.acme.example/api/v1/items?limit=100');
    expect(erpItemsUrl('http://erp.acme.example/', 100)).toBeNull();
    expect(erpItemsUrl('not a url', 100)).toBeNull();
  });

  it('the auth header is Bearer of the token', () => {
    expect(erpAuthHeader('tok')).toBe('Bearer tok');
  });

  it('parses both page shapes and skips non-items', () => {
    const page = {
      items: [
        { item_code: 'MAT-001', name: 'Cement 50kg', unit: 'bag', quantity_on_hand: 420, updated_at: '2026-12-05T10:00:00Z' },
        { code: 'EQP-007', name: 'Vibrator', uom: 'pc', quantity: 3, modified: '2026-12-05T11:00:00Z' },
        { code: '', name: 'no code', updated_at: 'x' },
        { name: 'no code at all', updated_at: 'x' },
      ],
    };
    const rows = parseErpItems(page);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ item_code: 'MAT-001', name: 'Cement 50kg', unit: 'bag', quantity_on_hand: 420 });
    expect(rows[1]).toMatchObject({ item_code: 'EQP-007', unit: 'pc', quantity_on_hand: 3 });
    const bare = parseErpItems([{ code: 'A-1', name: 'Bare array', updated_at: '2026-12-05T12:00:00Z' }]);
    expect(bare).toHaveLength(1);
    expect(bare[0]).toMatchObject({ item_code: 'A-1', unit: null, quantity_on_hand: null });
    expect(parseErpItems(null)).toEqual([]);
    expect(parseErpItems({})).toEqual([]);
  });

  it('a manual run needs a reason', () => {
    expect(erpRunSchema.safeParse({ reason: 'Sync now' }).success).toBe(true);
    expect(erpRunSchema.safeParse({}).success).toBe(false);
    expect(erpRunSchema.safeParse({ reason: 'x', extra: 1 }).success).toBe(false);
  });
});
