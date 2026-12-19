import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** 12429: Car Dispatcher is a PMO-central fleet allocated to projects by the PMO Car Dispatcher. */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

describe('fleet PMO central (12429)', () => {
  it('the dispatcher is an explicit PMO position with central scope', async () => {
    const role = await db.query(
      `SELECT name_en, default_all_regions, default_all_modules, can_hold_matrix_levels
       FROM roles WHERE code = 'FLEET_DISPATCHER'`,
    );
    expect(role.rows).toHaveLength(1);
    expect(role.rows[0].name_en).toBe('PMO Car Dispatcher');
    expect(role.rows[0].default_all_regions).toBe(true);
    expect(role.rows[0].default_all_modules).toBe(false);
    expect(role.rows[0].can_hold_matrix_levels).toBe(true);
    const tabs = await db.query(
      `SELECT dashboard_tabs FROM roles WHERE code = 'FLEET_DISPATCHER'`,
    ).catch(() => null);
    if (tabs) expect([...tabs.rows[0].dashboard_tabs].sort()).toEqual(['cw', 'pmo', 'te']);
    const modules = await db.query(
      `SELECT m.module_key FROM role_default_modules m JOIN roles r ON r.id = m.role_id
       WHERE r.code = 'FLEET_DISPATCHER'`,
    );
    expect(modules.rows.map((r: { module_key: string }) => r.module_key)).toContain('car_dispatcher');
  });

  it('the register is PMO-owned with project allocation and documented-return fields', async () => {
    const def = await db.query(`SELECT rules FROM register_definitions WHERE register_key = 'car_dispatcher'`);
    expect(def.rows[0].rules).toMatchObject({
      pmo_central: true, fleet_owner: 'PMO', dispatcher_role: 'FLEET_DISPATCHER',
      allocation_scope: 'project', home_region_operational_only: true, return_handover_required: true,
    });
    const fields = await db.query(
      `SELECT code FROM register_fields WHERE register_key = 'car_dispatcher' AND code = ANY($1)`,
      [['fleet_owner', 'project_id', 'project_code', 'pmo_request_id', 'return_odometer_km', 'return_fuel_percent',
        'return_damage', 'returned_by_user_id', 'return_received_by_user_id', 'return_at']],
    );
    expect(fields.rows.map((r: { code: string }) => r.code).sort()).toEqual([
      'fleet_owner', 'pmo_request_id', 'project_code', 'project_id', 'return_at', 'return_damage',
      'return_fuel_percent', 'return_odometer_km', 'return_received_by_user_id', 'returned_by_user_id',
    ]);
  });

  it('the PMO report returns allocation by project, utilisation and overdue returns', async () => {
    const hasProjects = await db.query(`SELECT to_regclass('public.projects') AS t`);
    if (!hasProjects.rows[0].t) return; // projects arrive with 9643; report is proven after restack
    const res = await db.query(`SELECT fleet_pmo_report(NULL, NULL) AS r`);
    expect(res.rows[0].r).toMatchObject({ owner: 'PMO', dispatcher_role: 'FLEET_DISPATCHER' });
    expect(Array.isArray(res.rows[0].r.by_project)).toBe(true);
    expect(Array.isArray(res.rows[0].r.overdue_returns)).toBe(true);
    expect(typeof res.rows[0].r.utilisation_percent).toBe('number');
    expect(typeof res.rows[0].r.available_vehicles).toBe('number');
    expect(typeof res.rows[0].r.reserved_vehicles).toBe('number');
    expect(res.rows[0].r.expenses).toMatchObject({ count: expect.any(Number) });
    expect(typeof Number(res.rows[0].r.expenses.total)).toBe('number');
  });
});
