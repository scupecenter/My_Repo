import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * WH-2 PO receipt check: the pieces agree with each other. Pure checks, no database: every SQL door the service calls is defined by a migration,
 * every route of the controller is in the contract, and the classes are registered in the app module.
 */
const api = join(__dirname, '..');
const migrationsDir = join(api, 'prisma', 'migrations');
const sql = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => readFileSync(join(migrationsDir, d.name, 'migration.sql'), 'utf8'))
  .join('\n');
const contract = readFileSync(join(api, '..', '..', 'contracts', 'openapi.yaml'), 'utf8');
const appModule = readFileSync(join(api, 'src', 'app.module.ts'), 'utf8');
const warehouseArea = readFileSync(join(api, 'src', 'warehouse', 'warehouse-area.providers.ts'), 'utf8');

describe("WH-2 PO receipt check", () => {
  it('every SQL door the service calls is defined by a migration', () => {
    const doors = ["po_receipt_check_json", "admin_save_po_receipt_check"];
    for (const d of doors) expect(sql, `${d} is not defined in any migration`).toMatch(new RegExp(`${d}\\s*[(']`));
  });
  it('every route of the controller is in the contract', () => {
    const routes: [string, string][] = [["get", "/warehouse/po-receipt-check-settings"], ["get", "/settings/warehouse-po-receipt-check"], ["put", "/settings/warehouse-po-receipt-check"]];
    for (const [method, path] of routes) {
      const pattern = path.split('/').map((s) => (s.startsWith(':') ? '\\{[^}]+\\}' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/');
      expect(new RegExp(`^  ${pattern}:`, 'm').test(contract), `${method} ${path} is not in openapi.yaml`).toBe(true);
    }
  });
  it('the classes are registered in the app module', () => {
    // Registration runs through the warehouse area list (app.module import ceiling):
    // the classes sit in WAREHOUSE_AREA_CONTROLLERS / WAREHOUSE_AREA_PROVIDERS and
    // app.module spreads both lists.
    for (const c of ["PoReceiptCheckController", "PoReceiptCheckService"]) expect(warehouseArea, `${c} is not in warehouse-area.providers.ts`).toContain(c);
    expect(appModule).toContain('...WAREHOUSE_AREA_CONTROLLERS');
    expect(appModule).toContain('...WAREHOUSE_AREA_PROVIDERS');
  });
});
