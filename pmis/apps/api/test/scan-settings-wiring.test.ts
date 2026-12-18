import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * WH-3 global scan: the pieces agree with each other. Pure checks, no database: every SQL door the service calls is defined by a migration,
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

describe("WH-3 global scan", () => {
  it('every SQL door the service calls is defined by a migration', () => {
    const doors = ["scan_everywhere_json", "admin_save_scan_everywhere"];
    for (const d of doors) expect(sql, `${d} is not defined in any migration`).toMatch(new RegExp(`${d}\\s*[(']`));
  });
  it('every route of the controller is in the contract', () => {
    const routes: [string, string][] = [["get", "/scan-settings"], ["get", "/settings/scan-everywhere"], ["put", "/settings/scan-everywhere"]];
    for (const [method, path] of routes) {
      const yamlPath = path.replace(/:([A-Za-z_]+)/g, '{$1}');
      const at = contract.indexOf(`  ${yamlPath}:`);
      expect(at, `${method} ${path} is not in openapi.yaml`).toBeGreaterThan(-1);
    }
  });
  it('the classes are registered in the app module', () => {
    for (const c of ["ScanSettingsController", "ScanSettingsService"]) expect(appModule, `${c} is not in app.module.ts`).toContain(c);
  });
});
