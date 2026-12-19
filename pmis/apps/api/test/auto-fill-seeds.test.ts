import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { team } from './reg-helpers';
import { plainAdmin } from './wf-helpers';

/** FINAL-S2 / migration 8022 (contract 0.15.8022): the rest of the default auto-fill rules are loaded into the engine of 8020. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('auto-fill rule seeds (FINAL-S2)', () => {
  it('loads the extension-booking and top-up rules, ON, next to the first set', async () => {
    const admin = await plainAdmin(app, db);
    const r = await admin.api.call('get', '/settings/register-link-derive');
    expect(r.status).toBe(200);
    const rules = r.body.rules as { register_key: string; field: string; from_field: string; to_field: string; enabled: boolean }[];
    expect(rules).toEqual(expect.arrayContaining([
      { register_key: 'car_dispatcher', field: 'parent_booking_id', from_field: 'engineer_user_id', to_field: 'engineer_user_id', enabled: true },
      { register_key: 'car_dispatcher', field: 'parent_booking_id', from_field: 'driver_user_id', to_field: 'driver_user_id', enabled: true },
      { register_key: 'car_dispatcher', field: 'parent_booking_id', from_field: 'guard_user_id', to_field: 'guard_user_id', enabled: true },
      { register_key: 'financial_advances', field: 'parent_advance_id', from_field: 'custodian_user_id', to_field: 'custodian_user_id', enabled: true },
      { register_key: 'financial_advances', field: 'parent_advance_id', from_field: 'engineer_user_id', to_field: 'engineer_user_id', enabled: true },
      { register_key: 'optical_fiber', field: 'procurement_record_id', from_field: 'team_id', to_field: 'team_id', enabled: true },
      // the first set (1094) is untouched
      { register_key: 'dismantle', field: 'closing_rn_id', from_field: 'doc_no', to_field: 'closing_rn_ref', enabled: true },
    ]));
  });

  it('the door reads the parent booking for an extension', async () => {
    const admin = await plainAdmin(app, db);
    const t = await team(app, db, 'car_dispatcher', 'car_dispatcher', 7);
    const uid = (await db.query(`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const parent = await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, approved_at, current_level)
       VALUES (gen_random_uuid(), 1, 'car_dispatcher', $1, 7, 'approved', true, $2::jsonb, now(), 3)
       RETURNING id, entity_id`, [t.site.id, JSON.stringify({ record_type: 'booking', engineer_user_id: uid, driver_user_id: uid, guard_user_id: uid })]);
    const fills = await admin.api.call('get', `/registers/car_dispatcher/link-derive/parent_booking_id?entity_id=${parent.rows[0].entity_id}`);
    expect(fills.status).toBe(200);
    expect(JSON.stringify(fills.body.fills)).toContain(uid);
    expect((fills.body.fills as { to_field: string }[]).map((f) => f.to_field).sort()).toEqual(['driver_user_id', 'engineer_user_id', 'guard_user_id']);
    await db.query(`DELETE FROM register_records WHERE id = $1`, [parent.rows[0].id]);
  });
});
