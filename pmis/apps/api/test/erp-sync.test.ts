import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { erpAllowsInbound, erpAllowsOutbound, erpAuthHeader, erpConflictPolicy, erpDirection, erpItemsUrl, erpPushPath, erpPushPayload, erpPushUrl, erpRunAllowed, parseErpItems } from '../src/erp-sync/erp-sync.providers';
import { erpRunSchema } from '../src/erp-sync/erp-sync.schema';

/** FT-34 (migration 12316): the ERP item mirror, off by default, direct activation from Settings. Pure checks, no database, no network. */
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '12316_erp_item_mirror', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '12316_erp_item_mirror.sql'), 'utf8');

describe('erp sync', () => {
  it('the migration and its mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('direct activation only: no catalogue replacement, no environment connection, job seeded on', () => {
    expect(mig).not.toContain('system_values_catalogue');
    expect(mig).toContain("'erp_sync', 'ERP item mirror sync'");
    expect(mig).toContain('is_active) VALUES');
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

  it('the saved direction is applied, unset keeps the inbound mirror', () => {
    expect(erpDirection('two_way')).toBe('two_way');
    expect(erpDirection('outbound')).toBe('outbound');
    expect(erpDirection('inbound')).toBe('inbound');
    expect(erpDirection(undefined)).toBe('inbound');
    expect(erpDirection('sideways')).toBe('inbound');
    expect(erpAllowsInbound('outbound')).toBe(false);
    expect(erpAllowsInbound('two_way')).toBe(true);
    expect(erpAllowsOutbound('inbound')).toBe(false);
    expect(erpAllowsOutbound('two_way')).toBe(true);
  });

  it('the saved conflict policy is applied, unset keeps external wins', () => {
    expect(erpConflictPolicy('manual')).toBe('manual');
    expect(erpConflictPolicy('local_wins')).toBe('local_wins');
    expect(erpConflictPolicy('external_wins')).toBe('external_wins');
    expect(erpConflictPolicy(undefined)).toBe('external_wins');
    expect(mig).toContain('erp_mirror_apply');
    expect(mig).toContain("p_policy = 'local_wins'");
    expect(mig).toContain('v_conflicts := v_conflicts + 1');
  });

  it('the saved push path is applied, https only, with the mirror payload', () => {
    expect(erpPushPath('/erp/items')).toBe('/erp/items');
    expect(erpPushPath('https://evil.example/x')).toBe('/sync');
    expect(erpPushPath(undefined)).toBe('/sync');
    expect(erpPushUrl('https://erp.acme.example/base/', '/push/items')).toBe('https://erp.acme.example/base/push/items');
    expect(erpPushUrl('http://erp.acme.example/', '/push')).toBeNull();
    const payload = erpPushPayload([{ item_code: 'A-1', name: 'Bolt', unit: 'pc', quantity_on_hand: 2, erp_updated_at: '2026-12-05T10:00:00Z' }], 'ACME');
    expect(payload).toMatchObject({ system: 'erp', company_code: 'ACME' });
    expect(payload.items).toHaveLength(1);
  });

  it('the direction and conflict policy also bind the sync-link doors', () => {
    expect(mig).toContain("v_direction = 'outbound'");
    expect(mig).toContain("v_policy = 'local_wins'");
    expect(mig).toContain('This integration is inbound only.');
    expect(mig).toContain('this link is outbound only');
  });

  it('deactivation stops sync for real: no run while off or unconfigured, test stays separate', () => {
    expect(erpRunAllowed(true, 'https://erp.acme.example', 'tok')).toBe(true);
    expect(erpRunAllowed(false, 'https://erp.acme.example', 'tok')).toBe(false);
    expect(erpRunAllowed(true, null, 'tok')).toBe(false);
    expect(erpRunAllowed(true, 'https://erp.acme.example', null)).toBe(false);
    const svc = readFileSync(join(__dirname, '..', 'src', 'erp-sync', 'erp-sync.service.ts'), 'utf8');
    expect(svc).toContain('erpRunAllowed(cfg.enabled, cfg.baseUrl, cfg.secret)');
    expect(svc).toContain('ERP integration is off');
    const ext = readFileSync(join(__dirname, '..', 'src', 'integrations', 'external-integrations.service.ts'), 'utf8');
    expect(ext).toContain('This integration is off. Enable it in Settings to push.');
    expect(ext).toContain('A secret is required to enable this integration.');
    expect(ext).toContain('The secret cannot be cleared while this integration is enabled.');
    expect(ext).toContain('An https base URL without embedded credentials is required to enable this integration.');
  });

  it('delete connection removes config and secret through one audited door', () => {
    expect(mig).toContain('erp_connection_delete');
    expect(mig).toContain("DELETE FROM public.ext_integration_settings WHERE kind = 'erp'");
    expect(mig).toContain("'erp_connection_delete', 'ext_integration_setting', 'erp'");
    expect(mig).toContain("calc_require_admin('admin.settings', true)");
  });

  it('a manual run needs a reason', () => {
    expect(erpRunSchema.safeParse({ reason: 'Sync now' }).success).toBe(true);
    expect(erpRunSchema.safeParse({}).success).toBe(false);
    expect(erpRunSchema.safeParse({ reason: 'x', extra: 1 }).success).toBe(false);
  });
});
