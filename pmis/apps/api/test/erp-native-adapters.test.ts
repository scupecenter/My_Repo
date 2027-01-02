import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyErpProbe, erpHealth, erpNativeConfig, oracleCreatePayload, oracleItemIdOf,
  oracleItemLookupUrl, oracleItemsUrl, oracleUpdatePayload, parseOracleItems, parseSapItems,
  sapCreatePayload, sapDescriptionUrl, sapItemUrl, sapItemsUrl, sapMetadataUrl, sapUpdatePayload,
} from '../src/common/erp-native-adapters';

/** Native SAP S/4HANA OData + Oracle Fusion REST adapters: real provider protocols, no generic POST /sync. */
const sap = erpNativeConfig({ sap_client: '100', sap_language: 'EN' }, 'sap');
const oracle = erpNativeConfig({ oracle_organization_code: 'M1' }, 'oracle');
const item = { item_code: "MAT'001", name: 'Cement 50kg', unit: 'BAG', quantity_on_hand: 10, erp_updated_at: '2026-12-23T00:00:00.000Z' };

describe('SAP S/4HANA OData adapter', () => {
  it('builds $metadata, paged $top/$skip reads with sap-client and delta $filter', () => {
    expect(sap.protocol).toBe('sap_odata_v2');
    expect(sapMetadataUrl('https://sap.acme.example', sap)).toContain('/sap/opu/odata/sap/API_PRODUCT_SRV/$metadata');
    expect(sapMetadataUrl('https://sap.acme.example', sap)).toContain('sap-client=100');
    const page = sapItemsUrl('https://sap.acme.example', sap, 100, 200);
    expect(page).toContain('/A_Product?');
    expect(page).toContain('%24top=100');
    expect(page).toContain('%24skip=200');
    expect(page).toContain('to_Description');
    const delta = erpNativeConfig({ sync_mode: 'delta' }, 'sap');
    expect(sapItemsUrl('https://sap.acme.example', delta, 10, 0, '2026-12-01T00:00:00.000Z'))
      .toContain('LastChangeDateTime');
    expect(sapItemsUrl('http://sap.acme.example', sap, 10, 0)).toBeNull();
  });

  it('escapes OData keys and builds create/update/description payloads', () => {
    expect(sapItemUrl('https://sap.acme.example', sap, item.item_code)).toContain("A_Product('MAT''001')");
    expect(sapDescriptionUrl('https://sap.acme.example', sap, 'MAT-1')).toContain("A_ProductDescription(Product='MAT-1',Language='EN')");
    expect(sapCreatePayload(item, sap)).toMatchObject({ Product: "MAT'001", BaseUnit: 'BAG' });
    expect(sapUpdatePayload(item)).toEqual({ BaseUnit: 'BAG' });
  });

  it('parses v2 d.results with to_Description and v4 value, /Date()/ included', () => {
    const v2 = { d: { results: [{ Product: 'MAT-1', BaseUnit: 'BAG', LastChangeDateTime: '/Date(1766534400000)/',
      to_Description: { results: [{ Language: 'EN', ProductDescription: 'Cement' }] } }] } };
    expect(parseSapItems(v2, sap)).toEqual([{ item_code: 'MAT-1', name: 'Cement', unit: 'BAG',
      quantity_on_hand: null, erp_updated_at: '2025-12-24T00:00:00.000Z' }]);
    const v4 = { value: [{ Product: 'MAT-2', ProductDescription: 'Steel', BaseUnit: 'KG', LastChangeDateTime: '2026-12-01T00:00:00Z' }] };
    expect(parseSapItems(v4, sap)[0]).toMatchObject({ item_code: 'MAT-2', name: 'Steel', unit: 'KG' });
  });
});

describe('Oracle Fusion REST adapter', () => {
  it('builds fscmRestApi itemsV2 pages with limit/offset, q finder and delta filter', () => {
    expect(oracle.protocol).toBe('oracle_fusion_rest');
    const page = oracleItemsUrl('https://oracle.acme.example', oracle, 100, 200);
    expect(page).toContain('/fscmRestApi/resources/11.13.18.05/itemsV2?');
    expect(page).toContain('limit=100');
    expect(page).toContain('offset=200');
    expect(page).toContain('onlyData=true');
    expect(decodeURIComponent(page!)).toContain("OrganizationCode='M1'");
    const delta = erpNativeConfig({ sync_mode: 'delta', oracle_organization_code: 'M1' }, 'oracle');
    expect(decodeURIComponent(oracleItemsUrl('https://oracle.acme.example', delta, 10, 0, '2026-12-01T00:00:00.000Z')!))
      .toContain('LastUpdateDate>2026-12-01');
    expect(oracleItemsUrl('http://oracle.acme.example', oracle, 10, 0)).toBeNull();
  });

  it('resolves ItemId by lookup and builds create/update payloads', () => {
    expect(decodeURIComponent(oracleItemLookupUrl('https://oracle.acme.example', oracle, 'MAT-1')!))
      .toContain("ItemNumber='MAT-1'");
    expect(oracleItemIdOf({ items: [{ ItemId: 12345, ItemNumber: 'MAT-1' }] })).toBe('12345');
    expect(oracleItemIdOf({ items: [] })).toBeNull();
    expect(oracleCreatePayload(item, oracle)).toMatchObject({ ItemNumber: "MAT'001", OrganizationCode: 'M1' });
    expect(oracleUpdatePayload(item)).toEqual({ ItemDescription: 'Cement 50kg', PrimaryUOMValue: 'BAG' });
  });

  it('parses the items envelope', () => {
    const page = { items: [{ ItemNumber: 'MAT-1', ItemDescription: 'Cement', PrimaryUOMValue: 'Bag', LastUpdateDate: '2026-12-01T00:00:00Z' }] };
    expect(parseOracleItems(page)).toEqual([{ item_code: 'MAT-1', name: 'Cement', unit: 'Bag',
      quantity_on_hand: null, erp_updated_at: '2026-12-01T00:00:00.000Z' }]);
  });
});

describe('native probe, health and wiring', () => {
  it('rejects wrong credentials: 401/403 is auth_failed, never ok', () => {
    expect(classifyErpProbe(401)).toMatchObject({ status: 'auth_failed', ok: false });
    expect(classifyErpProbe(403)).toMatchObject({ status: 'auth_failed', ok: false });
    expect(classifyErpProbe(200)).toMatchObject({ status: 'ok', ok: true });
    expect(classifyErpProbe(null)).toMatchObject({ status: 'unreachable', ok: false });
    expect(classifyErpProbe(500)).toMatchObject({ status: 'provider_error', ok: false });
  });

  it('derives connector health with last sync and last error', () => {
    expect(erpHealth({ enabled: true, configured: true, lastRunOutcome: 'ok', lastRunAt: 't1', lastSuccessAt: 't1', lastError: null, consecutiveFailures: 0 }).state).toBe('healthy');
    expect(erpHealth({ enabled: true, configured: true, lastRunOutcome: 'failed', lastRunAt: 't2', lastSuccessAt: 't1', lastError: 'boom', consecutiveFailures: 1 }))
      .toMatchObject({ state: 'degraded', last_error: 'boom', last_sync_at: 't2' });
    expect(erpHealth({ enabled: true, configured: true, lastRunOutcome: 'failed', lastRunAt: 't2', lastSuccessAt: null, lastError: 'boom', consecutiveFailures: 3 }).state).toBe('failing');
    expect(erpHealth({ enabled: false, configured: true, lastRunOutcome: null, lastRunAt: null, lastSuccessAt: null, lastError: null, consecutiveFailures: 0 }).state).toBe('off');
    expect(erpHealth({ enabled: true, configured: false, lastRunOutcome: null, lastRunAt: null, lastSuccessAt: null, lastError: null, consecutiveFailures: 0 }).state).toBe('not_configured');
  });

  it('the sync, link push and test doors use the native client for sap/oracle', () => {
    const sync = readFileSync(join(__dirname, '..', 'src', 'erp-sync', 'erp-sync.service.ts'), 'utf8');
    const ext = readFileSync(join(__dirname, '..', 'src', 'integrations', 'external-integrations.service.ts'), 'utf8');
    const client = readFileSync(join(__dirname, '..', 'src', 'integrations', 'erp-native-client.ts'), 'utf8');
    expect(sync).toContain('probeNativeErp');
    expect(sync).toContain('fetchNativeErpItems');
    expect(sync).toContain('pushNativeErpItems');
    expect(ext).toContain('pushNativeErpPayload');
    expect(ext).toContain('isNativeErpProvider(provider)');
    expect(client).toContain('x-csrf-token');
    expect(client).toContain('if-match');
    expect(client).not.toContain("'/sync'");
    // A native adapter never passes or runs anonymously, and a failed page
    // fails the whole read instead of storing a truncated item master.
    expect(sync).toContain('can never pass the native connection test');
    expect(sync).toContain('cfg.authType === "none") return null');
    expect(ext).toContain('the native ERP adapter requires a sealed credential');
    expect(client).not.toContain('out.length ? out : null');
    expect(client).toContain('descEtag');
  });

  it('invalid native settings fall back to provider defaults, never to a free URL', () => {
    const bad = erpNativeConfig({ sap_client: 'x', sap_service_path: 'https://evil.example/', oracle_api_version: 'latest' }, 'sap');
    expect(bad.sapClient).toBeNull();
    expect(bad.sapServicePath).toBe('/sap/opu/odata/sap/API_PRODUCT_SRV');
    expect(bad.oracleApiVersion).toBe('11.13.18.05');
  });
});

describe('erp audit wave: native quantity_on_hand is real when the provider returns it', () => {
  it('sap/oracle parse a returned stock quantity instead of forcing null', () => {
    expect(parseSapItems({ value: [{ Product: 'M1', ProductDescription: 'x', BaseUnit: 'EA',
      QuantityInBaseUnit: '7.5', LastChangeDateTime: '2026-12-01T00:00:00Z' }] }, sap)[0]!.quantity_on_hand).toBe(7.5);
    expect(parseOracleItems({ items: [{ ItemNumber: 'M2', ItemDescription: 'y', PrimaryUOMValue: 'Each',
      OnHandQuantity: 3, LastUpdateDate: '2026-12-01T00:00:00Z' }] })[0]!.quantity_on_hand).toBe(3);
  });
});
