import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ERP_ENTITIES, classifyErpEntityPreview, erpEntityCatalogue, erpEntityCompanyMismatch,
  erpEntityConfigsFromConfig, erpEntityUrl, parseErpEdi, serializeErpEdi,
} from '../src/erp-sync/erp-sync.entities';
import { ERP_PROVIDER_PRESETS, erpConfigFingerprint, erpIdempotencyKey, erpProviderFromConfig,
  erpRetryDelayMs, erpTestGate, parseErpItems, erpEffectiveMapping } from '../src/common/erp-providers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021532_erp_entities_edi', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '202701021532_erp_entities_edi.sql'), 'utf8');

describe('erp complete entities + EDI + custom field mapping (#3336)', () => {
  it('1 catalogue covers the complete ERP entity set for every provider', () => {
    expect(ERP_ENTITIES).toEqual(['items', 'vendors', 'customers', 'purchase_requisitions', 'purchase_orders',
      'goods_receipts', 'invoices', 'payments', 'contracts', 'assets', 'warehouses', 'cost_centers']);
    for (const provider of ['sap', 'oracle', 'dynamics', 'odoo', 'netsuite', 'quickbooks', 'xero', 'generic'] as const) {
      const cat = erpEntityCatalogue(provider);
      expect(cat.map((c) => c.entity)).toEqual([...ERP_ENTITIES]);
      expect(cat.every((c) => c.read_path.startsWith('/') && c.push_path.startsWith('/'))).toBe(true);
      expect(cat.every((c) => c.field_map.external_id && c.field_map.name)).toBe(true);
    }
  });

  it('2+3 per-entity enable, paths, format and custom field/custom-field mapping override presets', () => {
    const configs = erpEntityConfigsFromConfig({
      erp_provider: 'sap',
      erp_entity_mappings: JSON.stringify([
        { entity: 'invoices', enabled: true, read_path: '/custom/invoices', push_path: '/custom/invoices/push',
          format: 'csv', records_path: 'data.rows',
          field_map: { external_id: 'doc.no', name: 'doc.title', amount: 'totals.gross', currency: 'totals.ccy',
            status: 'state', reference: 'po.no', erp_updated_at: 'changed_at', company_code: 'company' },
          custom_fields: { tax_code: 'tax.code', '__proto__': 'evil', bad: '__proto__.x' } },
        { entity: 'invoices', enabled: false },
        { entity: 'nope', enabled: true },
        { entity: 'vendors', enabled: true, read_path: 'https://evil.example/x', format: 'yaml' },
      ]),
    });
    const inv = configs.find((c) => c.entity === 'invoices')!;
    expect(inv).toMatchObject({ enabled: true, read_path: '/custom/invoices', push_path: '/custom/invoices/push', format: 'csv' });
    expect(inv.custom_fields).toEqual({ tax_code: 'tax.code' });
    expect(configs.filter((c) => c.entity === 'invoices')).toHaveLength(1);
    expect(configs.find((c) => c.entity === 'vendors')).toMatchObject({ enabled: true, format: 'json' });
    expect(configs.find((c) => c.entity === 'vendors')!.read_path).not.toContain('evil');
    expect(configs.find((c) => c.entity === 'payments')!.enabled).toBe(false);
    const rows = parseErpEdi('invoices', JSON.stringify({ data: { rows: [
      { doc: { no: 'INV-1', title: 'Tower steel' }, totals: { gross: '1250.50', ccy: 'LYD' }, state: 'posted',
        po: { no: 'PO-9' }, changed_at: '2026-12-20T10:00:00Z', company: 'HQ', tax: { code: 'VAT15' } },
      { doc: { no: '', title: 'skip' }, changed_at: '2026-12-20T10:00:00Z' },
    ] } }), { ...inv, format: 'json' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity: 'invoices', external_id: 'INV-1', name: 'Tower steel', amount: 1250.5,
      currency: 'LYD', status: 'posted', reference: 'PO-9', company_code: 'HQ', custom_fields: { tax_code: 'VAT15' } });
    expect(erpEntityCompanyMismatch(rows, 'HQ')).toBe(false);
    expect(erpEntityCompanyMismatch(rows, 'OTHER')).toBe(true);
    expect(erpEntityUrl('https://erp.example/base/', inv, 25, 'limit')).toBe('https://erp.example/base/custom/invoices?limit=25');
    expect(erpEntityUrl('http://erp.example/', inv, 25, 'limit')).toBeNull();
  });

  it('4 provider presets parse their native envelopes without admin mapping', () => {
    const sap = erpEntityConfigsFromConfig({ erp_provider: 'sap', erp_entity_mappings: [{ entity: 'vendors', enabled: true }] })
      .find((c) => c.entity === 'vendors')!;
    const rows = parseErpEdi('vendors', JSON.stringify({ value: [{ Supplier: 'V-1', SupplierName: 'Acme', CompanyCode: 'HQ',
      LastChangeDateTime: '2026-12-20T10:00:00Z' }] }), sap);
    expect(rows[0]).toMatchObject({ external_id: 'V-1', name: 'Acme', company_code: 'HQ' });
  });

  it('5 EDI CSV/XML/EDIFACT/X12 parse and generate through the same mapping, safely', () => {
    const base = erpEntityConfigsFromConfig({ erp_entity_mappings: [{ entity: 'purchase_orders', enabled: true,
      field_map: { external_id: 'po_no', name: 'title', amount: 'total', currency: 'ccy', status: 'state',
        erp_updated_at: 'changed_at', company_code: 'company' }, custom_fields: { incoterm: 'terms' } }] })
      .find((c) => c.entity === 'purchase_orders')!;
    const csv = 'po_no,title,total,ccy,state,changed_at,company,terms\nPO-1,"Steel, galvanized",900,USD,open,2026-12-20T10:00:00Z,HQ,DAP\n';
    expect(parseErpEdi('purchase_orders', csv, { ...base, format: 'csv' })[0])
      .toMatchObject({ external_id: 'PO-1', name: 'Steel, galvanized', amount: 900, custom_fields: { incoterm: 'DAP' } });
    const xml = '<orders><order><po_no>PO-2</po_no><title>Cable</title><total>50</total><ccy>EUR</ccy><state>open</state><changed_at>2026-12-20T10:00:00Z</changed_at><company>HQ</company><terms>FOB</terms></order></orders>';
    expect(parseErpEdi('purchase_orders', xml, { ...base, format: 'xml', records_path: 'orders.order' })[0])
      .toMatchObject({ external_id: 'PO-2', name: 'Cable', amount: 50 });
    expect(parseErpEdi('purchase_orders', '<!DOCTYPE x [<!ENTITY e "boom">]><orders/>', { ...base, format: 'xml' })).toEqual([]);
    const ediCfg = { ...base, format: 'edifact' as const, record_segment: 'BGM',
      field_map: { external_id: 'BGM.2', name: 'FTX.4', amount: 'MOA.1.2', currency: 'MOA.1.3', status: 'STS.1',
        erp_updated_at: 'DTM.1.2', company_code: 'NAD.2' }, custom_fields: { incoterm: 'TOD.1' } };
    const edifact = "UNB+UNOC:3+ERP+SYS+261220:1000+1'UNH+1+ORDERS:D:96A:UN'BGM+220+PO-3+9'FTX+AAI+++Antennas'DTM+137:202612201000:203'NAD+BY+HQ'MOA+79:700:USD'STS+open'TOD+DAP'UNT+9+1'UNZ+1+1'";
    const ediRows = parseErpEdi('purchase_orders', edifact, ediCfg);
    expect(ediRows[0]).toMatchObject({ external_id: 'PO-3', name: 'Antennas', amount: 700, currency: 'USD',
      status: 'open', company_code: 'HQ', custom_fields: { incoterm: 'DAP' } });
    expect(ediRows[0]!.erp_updated_at).toBe('2026-12-20T10:00:00.000Z');
    const x12Cfg = { ...base, format: 'x12' as const, record_segment: 'BEG',
      field_map: { external_id: 'BEG.3', name: 'N9.2', amount: 'TDS.1', currency: 'CUR.2', status: 'REF.2',
        erp_updated_at: 'DTM.2', company_code: 'N1.4' }, custom_fields: { incoterm: 'FOB.1' } };
    const x12 = 'ISA*00*          *00*          *ZZ*ERP            *ZZ*SYS            *261220*1000*U*00401*000000001*0*P*>~GS*PO*ERP*SYS*20261220*1000*1*X*004010~ST*850*0001~BEG*00*SA*PO-4**20261220~N9*ZZ*Batteries~DTM*010*202612201000~N1*BY*HQ**HQ~CUR*BY*USD~REF*ZZ*open~TDS*800~FOB*DAP~SE*10*0001~GE*1*1~IEA*1*000000001~';
    expect(parseErpEdi('purchase_orders', x12, x12Cfg)[0])
      .toMatchObject({ external_id: 'PO-4', name: 'Batteries', amount: 800, currency: 'USD', company_code: 'HQ' });
    for (const cfg of [{ ...base, format: 'json' as const }, { ...base, format: 'csv' as const },
      { ...base, format: 'xml' as const, records_path: 'orders.order' }, ediCfg, x12Cfg]) {
      const out = serializeErpEdi('purchase_orders', ediRows, cfg, 'HQ');
      expect(out.body.length, cfg.format).toBeGreaterThan(10);
      expect(out.contentType).toBeTruthy();
      expect(parseErpEdi('purchase_orders', out.body, cfg)[0]?.external_id, cfg.format).toBe('PO-3');
    }
    const danger = serializeErpEdi('purchase_orders', [{ ...ediRows[0]!, name: '=cmd' }], { ...base, format: 'csv' }, 'HQ');
    expect(danger.body).toContain("'=cmd");
  });

  it('6 generic mirror migration: identical mirror, FORCE RLS, definer doors, conflict policy, reset', () => {
    expect(mig).toBe(mirror);
    expect(mig).toContain('CREATE TABLE IF NOT EXISTS public.erp_entity_records');
    expect(mig).toContain('PRIMARY KEY (entity, external_id)');
    expect(mig).toContain('FORCE ROW LEVEL SECURITY');
    expect(mig).toContain('erp_entity_mirror_apply');
    expect(mig).toContain("p_policy = 'local_wins'");
    expect(mig).toContain('erp_entity_records_json');
    expect(mig).toContain('erp_entities_info_json');
    expect(mig).toContain("''erp_entity_records'', ''delete'', ''sites''");
    expect(mig).not.toMatch(/CREATE TRIGGER/i);
    expect(mig).not.toMatch(/CREATE ROLE/i);
    expect(classifyErpEntityPreview(
      [{ entity: 'invoices', external_id: 'I1', name: 'A', status: null, amount: 1, currency: 'LYD', quantity: null,
        unit: null, reference: null, document_date: null, due_date: null, erp_updated_at: '2026-12-20T10:00:00.000Z',
        company_code: 'HQ', custom_fields: {} }],
      [{ entity: 'invoices', external_id: 'I1', name: 'B' }]))
      .toMatchObject({ previewed: 0, duplicates: 0, conflicts: 1 });
  });

  it('7+8 sync wiring, API doors, settings screen and contract carry entities/EDI/mapping', () => {
    const svc = readFileSync(join(__dirname, '..', 'src', 'erp-sync', 'erp-sync.service.ts'), 'utf8');
    for (const s of ['entityConfigs', 'parseErpEdi', 'serializeErpEdi', 'erp_entity_mirror_apply', 'entities:', 'entity_mirror'])
      expect(svc).toContain(s);
    const ctrl = readFileSync(join(__dirname, '..', 'src', 'erp-sync', 'erp-sync.controller.ts'), 'utf8');
    expect(ctrl).toContain('@Get("entities")');
    expect(ctrl).toContain('@Get("records")');
    const ext = readFileSync(join(__dirname, '..', 'src', 'integrations', 'external-integrations.service.ts'), 'utf8');
    expect(ext).toContain('erp_entity_mappings');
    expect(ext).toContain('entityConfigs');
    const web = readFileSync(join(root, 'apps', 'web', 'src', 'pages', 'settings', 'ExternalIntegrations.tsx'), 'utf8');
    expect(web).toContain("key: 'erp_entity_mappings'");
    expect(web).toContain("type: 'json'");
    for (const lang of ['en', 'ar']) {
      const i18n = JSON.parse(readFileSync(join(root, 'apps', 'web', 'src', 'i18n', `${lang}.json`), 'utf8')) as { extint: Record<string, string> };
      expect(i18n.extint.erp_entity_mappings, lang).toBeTruthy();
      expect(i18n.extint.erp_entities, lang).toBeTruthy();
    }
    const openapi = readFileSync(join(root, 'contracts', 'openapi.yaml'), 'utf8');
    expect(openapi).toContain('/integrations/erp/entities:');
    expect(openapi).toContain('/integrations/erp/records:');
    expect(openapi).toContain('erp_entity_mappings');
  });

  it('10 package 47 providers: NetSuite/QuickBooks/Xero presets parse native envelopes, company identity', () => {
    const cases = [
      { provider: 'netsuite', pack: 'netsuite_suitetalk', companyField: 'subsidiary',
        payload: { items: [{ itemId: 'A1', displayName: 'Widget', unitsType: 'ea', quantityOnHand: 3,
          lastModifiedDate: '2026-12-20T10:00:00Z', subsidiary: 'HQ' }] } },
      { provider: 'quickbooks', pack: 'quickbooks_online', companyField: 'RealmId',
        payload: { QueryResponse: { Item: [{ Sku: 'A1', Name: 'Widget', QtyOnHand: 3,
          MetaData: { LastUpdatedTime: '2026-12-20T10:00:00Z' }, RealmId: 'HQ' }] } } },
      { provider: 'xero', pack: 'xero', companyField: 'OrganisationID',
        payload: { Items: [{ Code: 'A1', Name: 'Widget', QuantityOnHand: 3,
          UpdatedDateUTC: '2026-12-20T10:00:00Z', OrganisationID: 'HQ' }] } },
    ] as const;
    for (const c of cases) {
      expect(erpProviderFromConfig({ erp_provider: c.provider })).toBe(c.provider);
      expect(ERP_PROVIDER_PRESETS[c.provider].pack).toBe(c.pack);
      expect(ERP_PROVIDER_PRESETS[c.provider].companyField).toBe(c.companyField);
      const items = parseErpItems(c.payload, erpEffectiveMapping({ erp_provider: c.provider }));
      expect(items, c.provider).toHaveLength(1);
      expect(items[0]).toMatchObject({ item_code: 'A1', name: 'Widget', quantity_on_hand: 3 });
      const cat = erpEntityCatalogue(c.provider);
      expect(cat).toHaveLength(12);
      expect(cat.every((x) => x.field_map.company_code === c.companyField)).toBe(true);
    }
  });

  it('11 test-connection fingerprint gate, retry/backoff, idempotency, delivery + complete delete wiring', () => {
    const cfg = { erp_provider: 'sap', base_url: 'https://erp.example.com', company_code: 'HQ' };
    const fp = erpConfigFingerprint(cfg, 'secret-value-123456');
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(erpConfigFingerprint({ ...cfg, company_code: 'OTHER' }, 'secret-value-123456')).not.toBe(fp);
    expect(erpConfigFingerprint(cfg, 'other-secret-123456')).not.toBe(fp);
    const now = Date.parse('2026-12-27T10:00:00Z');
    const tested = { ...cfg, last_test_fingerprint: fp, last_test_at: '2026-12-27T09:00:00Z', last_test_ok: true };
    expect(erpTestGate(tested, 'secret-value-123456', now).ok).toBe(true);
    expect(erpTestGate({ ...tested, company_code: 'OTHER' }, 'secret-value-123456', now).ok).toBe(false);
    expect(erpTestGate(tested, 'other-secret-123456', now).ok).toBe(false);
    expect(erpTestGate({ ...tested, last_test_at: '2026-12-25T09:00:00Z' }, 'secret-value-123456', now).ok).toBe(false);
    expect(erpTestGate(cfg, 'secret-value-123456', now).ok).toBe(false);
    expect([erpRetryDelayMs(1), erpRetryDelayMs(2), erpRetryDelayMs(3)]).toEqual([250, 500, 1000]);
    expect(erpIdempotencyKey(['sap', 'items', 'x'])).toBe(erpIdempotencyKey(['sap', 'items', 'x']));
    expect(erpIdempotencyKey(['sap', 'items', 'x'])).not.toContain('secret');
    for (const needle of ['erp_test_record', 'erp_delivery_record', 'dead letter',
      'DELETE FROM public.erp_entity_records', 'DELETE FROM public.erp_items',
      "DELETE FROM public.sync_events WHERE system = 'erp'",
      "DELETE FROM public.sync_links WHERE system = 'erp'"]) expect(mig).toContain(needle);
    const svc = readFileSync(join(__dirname, '..', 'src', 'erp-sync', 'erp-sync.service.ts'), 'utf8');
    for (const needle of ['withRetry', 'idempotency-key', 'recordDelivery', 'erp_test_record', 'testGate', 'offsetParam'])
      expect(svc).toContain(needle);
    const ext = readFileSync(join(__dirname, '..', 'src', 'integrations', 'external-integrations.service.ts'), 'utf8');
    expect(ext).toContain('erpTestGate({ ...submitted, ...testRecord }, effectiveSecret)');
    expect(ext).toContain("'netsuite', 'quickbooks', 'xero'");
    const web = readFileSync(join(root, 'apps', 'web', 'src', 'pages', 'settings', 'ExternalIntegrations.tsx'), 'utf8');
    for (const v of ['netsuite', 'quickbooks', 'xero']) expect(web).toContain(`value: '${v}'`);
  });

  it('9 security: no prototype paths, no DTD, bounded custom fields, secret never in entity config output', () => {
    const cfg = erpEntityConfigsFromConfig({ erp_entity_mappings: [{ entity: 'assets', enabled: true,
      field_map: { external_id: '__proto__.x', name: 'name' },
      custom_fields: Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`f${i}`, `v${i}`])) }] })
      .find((c) => c.entity === 'assets')!;
    expect(cfg.field_map.external_id).not.toContain('__proto__');
    expect(Object.keys(cfg.custom_fields).length).toBeLessThanOrEqual(40);
    expect(JSON.stringify(cfg)).not.toMatch(/secret|token|password/i);
  });
});

describe('erp audit wave: X12/EDIFACT transaction per entity', () => {
  const rec = (entity: 'invoices' | 'purchase_orders' | 'payments') => ({
    entity, external_id: 'X-1', name: 'Doc', status: 'open', amount: 10, currency: 'USD',
    quantity: null, unit: null, reference: null, document_date: null, due_date: null,
    erp_updated_at: '2026-12-20T10:00:00.000Z', company_code: 'HQ', custom_fields: {},
  });
  it('an invoice leaves as ST*810/GS*IN, never 850/PO; a PO stays 850/PO; payment is 820/RA', () => {
    const cfgFor = (entity: 'invoices' | 'purchase_orders' | 'payments') => ({
      ...erpEntityConfigsFromConfig({}).find((c) => c.entity === entity)!,
      format: 'x12' as const,
      field_map: { external_id: 'BIG.2', name: 'N9.2', amount: 'TDS.1', erp_updated_at: 'DTM.2' },
    });
    const inv = serializeErpEdi('invoices', [rec('invoices')], cfgFor('invoices'), 'HQ').body;
    expect(inv).toContain('ST*810*0001');
    expect(inv).toContain('GS*IN*');
    expect(inv).not.toContain('ST*850');
    const po = serializeErpEdi('purchase_orders', [rec('purchase_orders')], cfgFor('purchase_orders'), 'HQ').body;
    expect(po).toContain('ST*850*0001');
    expect(po).toContain('GS*PO*');
    const pay = serializeErpEdi('payments', [rec('payments')], cfgFor('payments'), 'HQ').body;
    expect(pay).toContain('ST*820*0001');
    expect(pay).toContain('GS*RA*');
  });
  it('EDIFACT message type is per entity too (INVOIC, not the entity slug)', () => {
    const cfg = { ...erpEntityConfigsFromConfig({}).find((c) => c.entity === 'invoices')!,
      format: 'edifact' as const, field_map: { external_id: 'BGM.2', name: 'FTX.4' } };
    expect(serializeErpEdi('invoices', [rec('invoices')], cfg, 'HQ').body).toContain('UNH+1+INVOIC:');
  });
});
