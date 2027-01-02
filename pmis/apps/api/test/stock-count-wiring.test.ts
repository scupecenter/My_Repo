import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * WH-1 stock count: the pieces agree with each other. Pure checks, no database: every SQL door the service calls is defined by a migration,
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

describe("WH-1 stock count", () => {
  it('every SQL door the service calls is defined by a migration', () => {
    const doors = ["wh_stock_count_json", "admin_save_wh_stock_count"];
    for (const d of doors) expect(sql, `${d} is not defined in any migration`).toMatch(new RegExp(`${d}\\s*[(']`));
  });
  it('every route of the controller is in the contract', () => {
    const routes: [string, string][] = [["get", "/warehouse/stock-count-settings"], ["get", "/settings/warehouse-stock-count"], ["put", "/settings/warehouse-stock-count"]];
    for (const [method, path] of routes) {
      const yamlPath = path.replace(/:([A-Za-z_]+)/g, '{$1}');
      const at = contract.indexOf(`  ${yamlPath}:`);
      expect(at, `${method} ${path} is not in openapi.yaml`).toBeGreaterThan(-1);
    }
  });
  it('the classes are registered in the app module', () => {
    for (const c of ["StockCountController", "StockCountService"]) expect(appModule, `${c} is not in app.module.ts`).toContain(c);
  });
});

describe('stock count door', () => {
  it('wh_stock_count_json requires a signed actor or a signed job, mirror identical', () => {
    const sql = readFileSync(join(__dirname, '../../db/sql/202701021242_warehouse_stock_count.sql'), 'utf8');
    const dir = readdirSync(join(__dirname, '../prisma/migrations')).find((d) => d.endsWith('_warehouse_stock_count'));
    expect(readFileSync(join(__dirname, '../prisma/migrations', dir as string, 'migration.sql'), 'utf8')).toBe(sql);
    const fn = sql.slice(sql.indexOf('FUNCTION wh_stock_count_json'), sql.indexOf('END $$;', sql.indexOf('FUNCTION wh_stock_count_json')));
    expect(fn).toContain("IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL");
  });
});
