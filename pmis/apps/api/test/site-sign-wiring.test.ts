import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { askDraft, boqMatch, claimKind, geofence, haversineM, receiptStatus, scanItemCode } from '../src/sitesign/site-sign.rules';

/** ISDP-04 Site Sign: pieces agree (SQL doors, contract routes, app module) and the pure rules behave. No database. */
const api = join(__dirname, '..');
const sql = readdirSync(join(api, 'prisma', 'migrations'), { withFileTypes: true })
  .filter((d) => d.isDirectory()).map((d) => readFileSync(join(api, 'prisma', 'migrations', d.name, 'migration.sql'), 'utf8')).join('\n');
const contract = readFileSync(join(api, '..', '..', 'contracts', 'openapi.yaml'), 'utf8');
const appModule = readFileSync(join(api, 'src', 'app.module.ts'), 'utf8');
const warehouseArea = readFileSync(join(api, 'src', 'warehouse', 'warehouse-area.providers.ts'), 'utf8');

describe('ISDP-04 Site Sign wiring', () => {
  it('every SQL door the service calls is defined by a migration', () => {
    for (const d of ['site_sign_settings_json', 'admin_save_site_sign_settings', 'site_sign_create', 'site_sign_list', 'site_sign_dn', 'site_sign_summary', 'site_sign_boq_qty', 'site_sign_claim_create', 'site_sign_claim_set_status', 'site_sign_claims_list'])
      expect(sql, `${d} missing`).toMatch(new RegExp(`${d}\\s*[(']`));
    expect(sql).toContain('site_sign_receipts');
    for (const t of ['site_sign_claims', 'site_sign_links', 'contract_boq', 'task_consumption', 'reservation', 'boq_over', 'site_sign_claim'])
      expect(sql, `${t} missing`).toContain(t);
    expect(sql).toContain('site_sign_require_view');
    // SELECT and EXECUTE are granted to both application roles alike in the migration (the deployment
    // sweep later consolidates the pmis_app alias into sham_app).
    expect(sql.split("ARRAY['sham_app', 'pmis_app']").length - 1).toBeGreaterThanOrEqual(2);
    expect(sql).toContain('notify_emit');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
  });
  it('every route is in the contract', () => {
    for (const p of ['/warehouse/site-sign/settings', '/settings/warehouse-site-sign', '/warehouse/site-sign', '/warehouse/site-sign/summary', '/warehouse/site-sign/dn/{movement_id}', '/warehouse/site-sign/ask-draft', '/warehouse/site-sign/claims', '/warehouse/site-sign/claims/{claim_id}/status', '/warehouse/site-sign/scan-qr', '/warehouse/site-sign/issue-qr', '/qr-labels/issue', '/qr-labels/verify', '/qr-labels/public-verify', '/qr-labels/scan', '/qr-labels/{jti}/revoke'])
      expect(contract, `${p} missing`).toContain(`  ${p}:`);
  });
  it('classes registered in app module', () => {
    // Registration runs through the warehouse area list (app.module import ceiling):
    // the classes sit in WAREHOUSE_AREA_CONTROLLERS / WAREHOUSE_AREA_PROVIDERS and
    // app.module spreads both lists.
    for (const c of ['SiteSignController', 'SiteSignService']) expect(warehouseArea, `${c} is not in warehouse-area.providers.ts`).toContain(c);
    expect(appModule).toContain('...WAREHOUSE_AREA_CONTROLLERS');
    expect(appModule).toContain('...WAREHOUSE_AREA_PROVIDERS');
  });
});
describe('ISDP-04 rules', () => {
  it('geofence inside/outside/no_gps', () => {
    expect(haversineM(32.9, 13.2, 32.9, 13.2)).toBe(0);
    expect(geofence(32.9, 13.2, 32.9, 13.2, 300).result).toBe('inside');
    expect(geofence(33.9, 13.2, 32.9, 13.2, 300).result).toBe('outside');
    expect(geofence(null, null, 32.9, 13.2, 300)).toEqual({ result: 'no_gps', distance_m: null });
  });
  it('scan codes: bare, QR url, junk', () => {
    expect(scanItemCode(' ant-01 ')).toBe('ANT-01');
    expect(scanItemCode('https://x/sites/1?item=RRU-9')).toBe('RRU-9');
    expect(scanItemCode('!!')).toBeNull();
  });
  it('status derivation', () => {
    expect(receiptStatus([{ expected_qty: 2, received_qty: 2 }])).toBe('signed');
    expect(receiptStatus([{ expected_qty: 2, received_qty: 1 }])).toBe('partial');
    expect(receiptStatus([{ expected_qty: 2, received_qty: 3 }])).toBe('discrepancy');
    expect(receiptStatus([{ expected_qty: 2, received_qty: 2, damaged_qty: 1 }])).toBe('discrepancy');
  });
  it('BOQ match: matched, over, no BOQ, check off', () => {
    expect(boqMatch(10, 4, 6)).toBe('matched');
    expect(boqMatch(10, 4, 7)).toBe('over');
    expect(boqMatch(null, 0, 5)).toBe('no_boq');
    expect(boqMatch(10, 9, 5, false)).toBe('not_checked');
  });
  it('claim kind from the signing difference', () => {
    expect(claimKind({ short: 0, damaged: 0, over: 0, boqOver: false })).toBeNull();
    expect(claimKind({ short: 2, damaged: 0, over: 0, boqOver: false })).toBe('short');
    expect(claimKind({ short: 2, damaged: 1, over: 0, boqOver: false })).toBe('damaged');
    expect(claimKind({ short: 0, damaged: 0, over: 1, boqOver: true })).toBe('boq_over');
  });
  it('ask draft never writes, lists needs', () => {
    const d = askDraft('Sign DN-1042 signed by Omar, packaging damaged');
    expect(d.dn_no).toBe('DN-1042');
    expect(d.packaging_condition).toBe('damaged');
    expect(d.needs).toContain('signature');
  });
});
