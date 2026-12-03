import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ENG-15 sign-off: the pieces agree with each other. Pure checks, no database: every SQL door the service calls is defined by a migration,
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

describe("ENG-15 sign-off", () => {
  it('every SQL door the service calls is defined by a migration', () => {
    const doors = ["signoff_settings_json", "wf_task_levels", "admin_save_signoff_settings"];
    for (const d of doors) expect(sql, `${d} is not defined in any migration`).toMatch(new RegExp(`${d}\\s*[(']`));
  });
  it('every route of the controller is in the contract', () => {
    const routes: [string, string][] = [["get", "/signoff-settings"], ["get", "/settings/document-signoff"], ["put", "/settings/document-signoff"], ["get", "/documents/signoffs"], ["post", "/documents/signoffs"], ["post", "/documents/signoffs/revocations"], ["get", "/documents/signoffs/:id/copy"]];
    for (const [method, path] of routes) {
      const pattern = path.split('/').map((s) => (s.startsWith(':') ? '\\{[^}]+\\}' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/');
      expect(new RegExp(`^  ${pattern}:`, 'm').test(contract), `${method} ${path} is not in openapi.yaml`).toBe(true);
    }
  });
  it('the classes are registered in the app module', () => {
    for (const c of ["SignoffController", "SignoffService"]) expect(appModule, `${c} is not in app.module.ts`).toContain(c);
  });
});
