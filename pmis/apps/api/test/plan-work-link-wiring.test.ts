import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * PW-1 plan row to work link: the pieces agree with each other. Pure checks, no database: every SQL door the service calls is defined by a migration,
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

describe("PW-1 plan row to work link", () => {
  it('every SQL door the service calls is defined by a migration', () => {
    const doors = ["daily_plan_json", "dp_needs_action", "dp_save_row", "dp_row_tasks_json", "dp_row_set_work_type", "dp_row_task_set", "dp_add_site", "dp_remove_site", "dp_lock", "dp_unlock", "dp_plan_history", "dp_plan_triage_get", "dp_plan_claim", "dp_plan_triage", "dp_import_rows", "dp_settings_json", "admin_set_daily_plan_settings", "dp_export_json"];
    for (const d of doors) expect(sql, `${d} is not defined in any migration`).toMatch(new RegExp(`${d}\\s*[(']`));
  });
  it('every route of the controller is in the contract', () => {
    const routes: [string, string][] = [["get", "/daily-plans/plan-rows/:rowId/tasks"], ["put", "/daily-plans/plan-rows/:rowId/work-type"], ["put", "/daily-plans/plan-rows/:rowId/tasks/:taskId"]];
    for (const [method, path] of routes) {
      const pattern = path.split('/').map((s) => (s.startsWith(':') ? '\\{[^}]+\\}' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/');
      expect(new RegExp(`^  ${pattern}:`, 'm').test(contract), `${method} ${path} is not in openapi.yaml`).toBe(true);
    }
  });
  it('the classes are registered in the app module', () => {
    for (const c of ["DailyPlanController", "DailyPlanService", "DailyPlanSettingsController"]) expect(appModule, `${c} is not in app.module.ts`).toContain(c);
  });
});
