import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyErpPreview, ERP_PROVIDER_PRESETS, erpAllowsInbound, erpAllowsOutbound, erpAuthFromConfig, erpAuthHeaders, erpCompanyMismatch, erpConflictPolicy, erpDirection, erpEffectiveMapping, erpFieldPath, erpItemsUrl, erpMappingFromConfig, erpProviderFromConfig, erpPushPath, erpPushPayload, erpPushUrl, erpRunAllowed, parseErpItems } from '../src/common/erp-providers';
import { erpRunSchema } from '../src/erp-sync/erp-sync.schema';

/** FT-34 (migration 12316): the ERP item mirror, off by default, direct activation from Settings. Pure checks, no database, no network. */
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '999501_erp_item_mirror', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '999501_erp_item_mirror.sql'), 'utf8');

describe('erp sync', () => {
  it('the migration and its mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the outbound door keeps the 96311 ext_sync_tick guard (999501 sorts after 96311 and must not wipe it)', () => {
    expect(mig).toContain("public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_sync_tick'");
  });

  it('the mark door keeps the 96311 ext_sync_tick guard over the 9633 restatement (9633 sorts after 96311 and wipes it; 999501 sorts after 9633)', () => {
    const mark = mig.slice(mig.indexOf('CREATE OR REPLACE FUNCTION public.sync_event_mark'));
    expect(mark).toContain("public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_sync_tick'");
    expect(mark).toContain("PERFORM public.calc_require_admin('admin.settings', true);");
    expect(mark).toContain('PERFORM public.ext_require_enabled(ev.system);');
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
    expect(erpAuthHeaders({ type: 'bearer', header: 'Authorization', prefix: 'Bearer' }, 'tok')).toEqual({ authorization: 'Bearer tok' });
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
    expect(svc).toContain('erpRunAllowed(cfg.enabled, cfg.baseUrl, cfg.secret, cfg.authType)');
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

  it('any ERP: the saved read path, method inputs and limit parameter are applied, https only', () => {
    expect(erpItemsUrl('https://erp.acme.example/base/', 50, '/odata/Items', 'pageSize')).toBe('https://erp.acme.example/base/odata/Items?pageSize=50');
    expect(erpItemsUrl('https://erp.acme.example/', 50, 'https://evil.example/x', 'limit;drop')).toBe('https://erp.acme.example/api/v1/items?limit=50');
    expect(erpItemsUrl('https://user:pass@erp.acme.example/', 50)).toBeNull();
    const svc = readFileSync(join(__dirname, '..', 'src', 'erp-sync', 'erp-sync.service.ts'), 'utf8');
    expect(svc).toContain('method: cfg.readMethod');
    expect(svc).toContain('erpItemsUrl(cfg.baseUrl, cfg.maxItemsPerRun, cfg.readPath, cfg.readLimitParam)');
    expect(svc).toContain('parseErpItems(payload, cfg.mapping)');
    expect(svc).toContain('erpCompanyMismatch(payload, cfg.provider, cfg.companyCode, cfg.mapping)');
  });

  it('any ERP: the field mapping reads the envelope and nested ERP field names into system fields', () => {
    const mapping = erpMappingFromConfig({
      items_path: 'data.results', field_item_code: 'sku', field_name: 'title', field_unit: 'measure.code',
      field_quantity_on_hand: 'stock.qty', field_erp_updated_at: 'modified_at',
    });
    const rows = parseErpItems({
      data: { results: [
        { sku: 1001, title: 'Cable drum', measure: { code: 'roll' }, stock: { qty: '12.5' }, modified_at: 1765000000 },
        { sku: 'X-2', title: 'No date', stock: { qty: 1 }, modified_at: 'not-a-date' },
        { code: 'LEGACY', name: 'Alias must not win over the mapping', updated_at: '2026-12-05T10:00:00Z' },
      ] },
    }, mapping);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ item_code: '1001', name: 'Cable drum', unit: 'roll', quantity_on_hand: 12.5 });
    expect(rows[0]!.erp_updated_at).toBe(new Date(1765000000 * 1000).toISOString());
    expect(parseErpItems({ items: [] }, mapping)).toEqual([]);
    expect(erpFieldPath('__proto__.polluted')).toBeNull();
    expect(erpFieldPath('a.b.c')).toBe('a.b.c');
    expect(erpFieldPath('a b')).toBeNull();
    const payload = erpPushPayload(rows, 'ACME', mapping);
    expect(payload.items).toEqual([{ sku: '1001', title: 'Cable drum', measure: { code: 'roll' }, stock: { qty: 12.5 }, modified_at: rows[0]!.erp_updated_at }]);
  });

  it('any ERP: the saved auth type presents the sealed secret safely, none sends nothing', () => {
    expect(erpAuthHeaders(erpAuthFromConfig({}), 'tok')).toEqual({ authorization: 'Bearer tok' });
    expect(erpAuthHeaders(erpAuthFromConfig({ auth_type: 'bearer', auth_prefix: 'Token' }), 'tok')).toEqual({ authorization: 'Token tok' });
    expect(erpAuthHeaders(erpAuthFromConfig({ auth_type: 'api_key', auth_header: 'X-Custom-Key' }), 'tok')).toEqual({ 'x-custom-key': 'tok' });
    expect(erpAuthHeaders(erpAuthFromConfig({ auth_type: 'api_key', auth_header: 'Host' }), 'tok')).toEqual({ 'x-api-key': 'tok' });
    expect(erpAuthHeaders(erpAuthFromConfig({ auth_type: 'basic' }), 'user:pass')).toEqual({ authorization: `Basic ${Buffer.from('user:pass').toString('base64')}` });
    expect(erpAuthHeaders(erpAuthFromConfig({ auth_type: 'none' }), 'tok')).toEqual({});
    expect(erpRunAllowed(true, 'https://erp.acme.example', null, 'none')).toBe(true);
    expect(erpRunAllowed(true, 'https://erp.acme.example', null, 'api_key')).toBe(false);
    const ext = readFileSync(join(__dirname, '..', 'src', 'integrations', 'external-integrations.service.ts'), 'utf8');
    for (const key of ['read_path', 'read_method', 'read_limit_param', 'items_path', 'field_item_code', 'field_name', 'field_unit', 'field_quantity_on_hand', 'field_erp_updated_at', 'auth_type', 'auth_header', 'auth_prefix']) {
      expect(ext).toContain(`${key}:`);
    }
    expect(ext).toContain('Basic auth needs the secret as user:password.');
    expect(ext).toContain('erpAuthHeaders(erpAuthFromConfig(s.config), s.secret)');
    expect(ext).toContain('requestPinnedHttpsBody(resolved.target');
  });

  it('the connection test proves the mapping with a sample, before and after enabling', () => {
    const svc = readFileSync(join(__dirname, '..', 'src', 'erp-sync', 'erp-sync.service.ts'), 'utf8');
    expect(svc).toContain('sample: items?.[0] ?? null');
    expect(svc).toContain('field_mapping: cfg?.mapping ?? null');
    expect(svc).toContain('erpRunAllowed(cfg.enabled, cfg.baseUrl, cfg.secret, cfg.authType)');
    const web = readFileSync(join(root, 'apps', 'web', 'src', 'pages', 'settings', 'ExternalIntegrations.tsx'), 'utf8');
    for (const key of ['read_path', 'read_method', 'auth_type', 'auth_header', 'items_path', 'field_item_code', 'field_quantity_on_hand']) {
      expect(web).toContain(`key: '${key}'`);
    }
    expect(web).toContain('erp-test-sample');
    for (const lang of ['en', 'ar']) {
      const i18n = JSON.parse(readFileSync(join(root, 'apps', 'web', 'src', 'i18n', `${lang}.json`), 'utf8')) as { extint: Record<string, string> };
      for (const key of ['read_path', 'read_method', 'auth_type', 'auth_api_key', 'auth_basic', 'auth_none', 'items_path', 'field_item_code', 'field_name', 'field_unit', 'field_quantity_on_hand', 'field_erp_updated_at', 'erp_test_sample']) {
        expect(i18n.extint[key], `${lang}.${key}`).toBeTruthy();
      }
    }
  });

  it('a manual run needs a reason', () => {
    expect(erpRunSchema.safeParse({ reason: 'Sync now', confirm: true }).success).toBe(true);
    expect(erpRunSchema.safeParse({ reason: 'Sync now' }).success).toBe(false);
    expect(erpRunSchema.safeParse({}).success).toBe(false);
    expect(erpRunSchema.safeParse({ reason: 'x', extra: 1 }).success).toBe(false);
  });

  it('each named ERP provider independently: 9616 pack map, company identity, preview', () => {
    const cases = [
      { provider: 'sap', pack: 'sap_s4hana', companyField: 'CompanyCode',
        payload: { value: [{ Product: 'SAP-1', ProductDescription: 'Valve', BaseUnit: 'EA', CompanyCode: 'HQ', LastChangeDateTime: '2026-12-05T10:00:00Z' }] },
        foreign: { value: [{ Product: 'SAP-2', ProductDescription: 'Other', BaseUnit: 'EA', CompanyCode: 'OTHER', LastChangeDateTime: '2026-12-05T10:00:00Z' }] } },
      { provider: 'oracle', pack: 'oracle_fusion', companyField: 'BusinessUnitId',
        payload: { items: [{ ItemNumber: 'ORA-1', ItemDescription: 'Pump', PrimaryUOMValue: 'EA', BusinessUnitId: 'HQ', LastUpdateDate: '2026-12-05T10:00:00Z' }] },
        foreign: { items: [{ ItemNumber: 'ORA-2', ItemDescription: 'Other', PrimaryUOMValue: 'EA', BusinessUnitId: 'OTHER', LastUpdateDate: '2026-12-05T10:00:00Z' }] } },
      { provider: 'dynamics', pack: 'dynamics365_fno', companyField: 'dataAreaId',
        payload: { value: [{ ItemNumber: 'DYN-1', ProductName: 'Cable', UnitSymbol: 'm', dataAreaId: 'HQ', ModifiedDateTime: '2026-12-05T10:00:00Z' }] },
        foreign: { value: [{ ItemNumber: 'DYN-2', ProductName: 'Other', UnitSymbol: 'm', dataAreaId: 'OTHER', ModifiedDateTime: '2026-12-05T10:00:00Z' }] } },
      { provider: 'odoo', pack: 'odoo', companyField: 'company_id',
        payload: { result: [{ default_code: 'ODO-1', name: 'Antenna', company_id: 'HQ', write_date: '2026-12-05T10:00:00Z' }] },
        foreign: { result: [{ default_code: 'ODO-2', name: 'Other', company_id: 'OTHER', write_date: '2026-12-05T10:00:00Z' }] } },
      { provider: 'generic', pack: 'generic_rest_json', companyField: 'company_code',
        payload: { items: [{ item_code: 'GEN-1', name: 'Bracket', unit: 'pc', company_code: 'HQ', updated_at: '2026-12-05T10:00:00Z' }] },
        foreign: { items: [{ item_code: 'GEN-2', name: 'Other', unit: 'pc', company_code: 'OTHER', updated_at: '2026-12-05T10:00:00Z' }] } },
    ] as const;
    for (const c of cases) {
      expect(erpProviderFromConfig({ erp_provider: c.provider })).toBe(c.provider);
      expect(ERP_PROVIDER_PRESETS[c.provider].pack).toBe(c.pack);
      expect(ERP_PROVIDER_PRESETS[c.provider].companyField).toBe(c.companyField);
      const mapping = erpEffectiveMapping({ erp_provider: c.provider });
      const items = parseErpItems(c.payload, mapping);
      expect(items, c.provider).toHaveLength(1);
      expect(erpCompanyMismatch(c.payload, c.provider, 'HQ', mapping), c.provider).toBe(false);
      expect(erpCompanyMismatch(c.foreign, c.provider, 'HQ', mapping), c.provider).toBe(true);
      expect(classifyErpPreview([...items, ...items], [{ item_code: items[0]!.item_code, name: 'Different' }]), c.provider)
        .toMatchObject({ previewed: 0, duplicates: 1, conflicts: 1 });
    }
    expect(erpEffectiveMapping({ erp_provider: 'sap', field_item_code: 'Matnr' }).item_code).toBe('Matnr');
    expect(erpProviderFromConfig({ erp_provider: 'nope' })).toBe('generic');
  });

  it('the preview counts a quantity or unit change as a conflict, an identical row as a duplicate', () => {
    const item = { item_code: 'MAT-9', name: 'Bolt', unit: 'pc', quantity_on_hand: 5, erp_updated_at: '2026-12-05T10:00:00Z' };
    expect(classifyErpPreview([item], [{ item_code: 'MAT-9', name: 'Bolt', unit: 'pc', quantity_on_hand: 5 }]))
      .toMatchObject({ previewed: 0, duplicates: 1, conflicts: 0 });
    expect(classifyErpPreview([item], [{ item_code: 'MAT-9', name: 'Bolt', unit: 'pc', quantity_on_hand: 4 }]))
      .toMatchObject({ previewed: 0, duplicates: 0, conflicts: 1 });
    expect(classifyErpPreview([item], [{ item_code: 'MAT-9', name: 'Bolt', unit: 'box', quantity_on_hand: 5 }]))
      .toMatchObject({ previewed: 0, duplicates: 0, conflicts: 1 });
  });

  it('the manual run contract carries the explicit confirmation the schema enforces', () => {
    expect(erpRunSchema.safeParse({ reason: 'run after preview', confirm: true }).success).toBe(true);
    expect(erpRunSchema.safeParse({ reason: 'run after preview' }).success).toBe(false);
    const openapi = readFileSync(join(root, 'contracts', 'openapi.yaml'), 'utf8');
    expect(openapi).toContain('required: [reason, confirm]');
    expect(openapi).toContain('confirm: {type: boolean, enum: [true]}');
  });
});

describe('erp sync circuit breaker and dead-letter', () => {
  const svc = readFileSync(join(__dirname, '..', 'src', 'erp-sync', 'erp-sync.service.ts'), 'utf8');

  it('the run is gated and recorded through the one breaker engine (99994), no parallel engine', () => {
    expect(svc).toContain('integration_circuit_allow');
    expect(svc).toContain('integration_circuit_record');
    expect(svc).toContain('erp-sync:${cfg.provider}');
    expect(svc).toContain("value -> 'circuit'");
    expect(svc).not.toContain('CREATE TABLE');
  });

  it('an open circuit fails fast and a failed fetch/push parks a visible dead letter for full-state replay', () => {
    expect(svc).toContain('ERP circuit open; retry after');
    expect(svc).toContain('kind: "erp_sync_deferred"');
    expect(svc).toContain('kind: "erp_sync_fetch"');
    expect(svc).toContain('kind: "erp_sync_push"');
    expect(svc).toContain('next successful sync re-pushes the full mirror');
  });
});

describe('circuit doors admit the ERP jobs (999991 delta over 99994)', () => {
  it('migration and mirror are byte-identical and admit the signed erp_sync/external_monitor jobs', () => {
    const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '999991_erp_circuit_job_allowlist', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db', 'sql', '999991_erp_circuit_job_allowlist.sql'), 'utf8');
    expect(mig).toBe(mirror);
    expect(mig).toContain("'erp_sync', 'external_monitor'");
    expect(mig).toContain('integration_circuit_allow');
    expect(mig).toContain('integration_circuit_record');
  });
});
