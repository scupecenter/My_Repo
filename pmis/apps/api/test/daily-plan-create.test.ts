import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

/**
 * Migration 0826: the Create-plan door (GET /daily-plans/needs-action) - every site that needs
 * action (closed = completed by the workflow's final milestone AND no open problem, computed live), the plan type + engineer + company on the
 * row (dp_save_row), and the discipline default view (a view, not a permission). Region 6; synthetic sites only.
 */
const REGION = 6;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let l1: Actor;
let cwEng: Actor;
let openSite: { id: string; code: string };
let doneSite: { id: string; code: string };
let partyId: string;
type J = Record<string, any>;

async function site(status: string): Promise<{ id: string; code: string }> {
  const code = `CP${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
  const r = await db.query(
    `INSERT INTO sites (site_code, owner_site_id, name, region_id, workflow_version_id, delivery_scenario, overall_status, scope_tower_erection, updated_at)
     VALUES ($1, $2, $3, $4, $5, 'new_build', $6::"OverallStatus", 'yes', now()) RETURNING id`,
    [code, `OWN-${code}`, `Site ${code}`, REGION, wf.rows[0].id, status],
  );
  return { id: r.rows[0].id as string, code };
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  l1 = await actor(app, db, { level: 'entry', regions: [REGION], grants: [['sites', 'view'], ['sites', 'edit']] });
  cwEng = await actor(app, db, { level: 'entry', regions: [REGION], grants: [['sites', 'view'], ['sites', 'edit']] });
  await db.query(
    `INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at)
     SELECT 'daily_plan', 1, 'any_one', $1, false, now() WHERE NOT EXISTS (SELECT 1 FROM matrix_cells WHERE register_key = 'daily_plan' AND level = 1 AND region_id = $1) RETURNING id`,
    [REGION],
  );
  const cell = await db.query(`SELECT id FROM matrix_cells WHERE register_key = 'daily_plan' AND level = 1 AND region_id = $1 ORDER BY id DESC LIMIT 1`, [REGION]);
  await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user', $2), ($1, 'user', $3) ON CONFLICT DO NOTHING`, [cell.rows[0].id, l1.user.id, cwEng.user.id]);
  // the CW role for the discipline default
  const role = await db.query(`SELECT id FROM roles WHERE code = 'SITE_ENG_CW'`);
  await db.query(
    `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules, valid_from, assigned_by)
     VALUES ($1, $2, 'entry'::"PermissionLevel", true, true, now() - interval '1 day', $3)`,
    [cwEng.user.id, role.rows[0].id, admin.user.id],
  );
  openSite = await site('in_progress');
  doneSite = await site('completed');
  await site('cancelled');
  const party = await db.query(`INSERT INTO external_parties (name, type) VALUES ($1, 'cw_contractor') RETURNING id`, [`CP-Contractor ${Date.now()} (synthetic)`]);
  partyId = party.rows[0].id as string;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const needs = (a: Actor) => a.api.call('get', `/daily-plans/needs-action?region_id=${REGION}`);
const listed = (body: J, siteId: string): J | undefined => (body.sites as J[]).find((s) => s.site_id === siteId);

async function snag(siteId: string, status: string): Promise<string> {
  const t = await db.query(`SELECT id FROM snag_types WHERE code = 'QC_GENERAL' LIMIT 1`);
  const r = await db.query(
    `INSERT INTO snags (site_id, region_id, snag_type_id, scope, description, status, raised_by)
     VALUES ($1, $2, $3, 'CW', 'synthetic problem', $4, $5) RETURNING id`,
    [siteId, REGION, t.rows[0].id, status, admin.user.id],
  );
  return r.rows[0].id as string;
}

describe('the Create-plan door (0826)', () => {
  it('lists every site that needs action with why, and the caller discipline default', async () => {
    const res = await needs(l1);
    expect(res.status).toBe(200);
    expect(listed(res.body, openSite.id)?.why).toEqual(['open_work']);
    expect(listed(res.body, doneSite.id)).toBeUndefined();
    expect(res.body.sites.every((s: J) => s.overall_status !== 'cancelled')).toBe(true);
    // no SITE_ENG role: the default view is all
    expect(res.body.discipline).toEqual({ enabled: true, default: 'all' });
    // the CW engineer defaults to the CW view (a view default, never a permission)
    const res2 = await needs(cwEng);
    expect(res2.body.discipline.default).toBe('cw');
    const site = listed(res2.body, openSite.id) as J;
    expect(site.cw).toBe(true);
    expect(site.te).toBe(false);
  });

  it('a completed site with an open problem is listed again, and leaves when the problem closes (17:57)', async () => {
    const sid = await snag(doneSite.id, 'open');
    let res = await needs(l1);
    expect(listed(res.body, doneSite.id)?.why).toEqual(['open_problem']);
    expect(listed(res.body, doneSite.id)?.open_problems).toBe(1);
    await db.query(`UPDATE snags SET status = 'closed', closed_at = now(), closed_by = $1 WHERE id = $2`, [admin.user.id, sid]);
    res = await needs(l1);
    expect(listed(res.body, doneSite.id)).toBeUndefined();
  });

  it('a completed site with an open field trip is listed with why open_trip, and leaves when the trip finishes (1078)', async () => {
    // the vehicle leg: a trip-linked booking not returned and not cancelled keeps the site listed
    const b = await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, created_by, level_opened_at, state)
       VALUES (gen_random_uuid(), 'car_dispatcher', 'booking', NULL, NULL, true, 2, $1::jsonb, $2, now(), 'entry') RETURNING id`,
      [JSON.stringify({ field_trip_ref: 'syn-trip-1', site_id: doneSite.id, booking_state: 'on_trip' }), admin.user.id],
    );
    let res = await needs(l1);
    expect(listed(res.body, doneSite.id)?.why).toEqual(['open_trip']);
    await db.query(`UPDATE register_records SET data = data || '{"booking_state": "returned"}'::jsonb WHERE id = $1`, [b.rows[0].id]);
    res = await needs(l1);
    expect(listed(res.body, doneSite.id)).toBeUndefined();
    // the Site Requests leg: a trip-linked request keeps the site listed only while it waits for a decision
    const q = await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, created_by, level_opened_at, state)
       VALUES (gen_random_uuid(), 'permits_hse', NULL, $1, $2, false, 1, '{"field_trip_ref": "syn-trip-2", "request_kind": "exploratory_visit"}'::jsonb, $3, now(), 'entry') RETURNING id`,
      [doneSite.id, REGION, admin.user.id],
    );
    res = await needs(l1);
    expect(listed(res.body, doneSite.id)?.why).toEqual(['open_trip']);
    await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [q.rows[0].id]);
    res = await needs(l1);
    expect(listed(res.body, doneSite.id)).toBeUndefined();
  });

  it('the plan type, the engineer and the company ride the row through dp_save_row', async () => {
    const date = '2025-06-18';
    const dayBefore = await l1.api.call('get', `/daily-plans?date=${date}&region_id=${REGION}`);
    const plan = (dayBefore.body.plans as J[]).find((x) => x.region_id === REGION);
    const add = await l1.api.call('post', `/daily-plans/${date}/regions/${REGION}/sites`, { site_code: openSite.code }, plan ? { 'if-match': `"${plan.version}"` } : undefined);
    expect(add.status).toBe(200);
    const ver = `"${(add.body.plans as J[]).find((p) => p.region_id === REGION)!.version}"`;
    const bad = await l1.api.call('patch', `/daily-plans/${date}/regions/${REGION}/sites/${openSite.id}`, { plan_type: 'nonsense' }, { 'if-match': ver });
    expect(bad.status).toBe(422);
    const ok = await l1.api.call(
      'patch',
      `/daily-plans/${date}/regions/${REGION}/sites/${openSite.id}`,
      { plan_type: 'other', plan_type_other: 'Cable rerun (synthetic)', assignee_user_id: cwEng.user.id, company_party_id: partyId },
      { 'if-match': ver },
    );
    expect(ok.status).toBe(200);
    const row = (ok.body.rows as J[]).find((r) => r.site_id === openSite.id) as J;
    expect(row.plan_type).toBe('other');
    expect(row.values.plan_type).toBe('Other (write it)');
    expect(row.values.plan_type_other).toBe('Cable rerun (synthetic)');
    expect(row.assignee_user_id).toBe(cwEng.user.id);
    expect(row.values.assignee).toBeTruthy();
    expect(row.company_party_id).toBe(partyId);
    expect(row.values.company).toContain('CP-Contractor');
  });

  it('the wider columns are known, and the discipline toggle lives in the Daily Plan settings', async () => {
    const settings = await admin.api.call('get', '/settings/daily-plan');
    expect(settings.status).toBe(200);
    for (const k of ['plan_type', 'assignee', 'company', 'overall_status', 'delivery_scenario']) {
      expect(settings.body.known_columns).toContain(k);
    }
    expect(settings.body.discipline_view).toEqual({ enabled: true });
    const body = {
      columns: settings.body.columns,
      default_region_scope: settings.body.default_region_scope,
      auto_lock_time: settings.body.auto_lock_time,
      reminder_hour: settings.body.reminder_hour,
      discipline_view: { enabled: false },
      reason: 'Discipline view off (synthetic)',
    };
    const put = await admin.api.call('put', `/settings/daily-plan`, body, { 'if-match': `"${settings.body.version}"` });
    expect(put.status).toBe(200);
    expect(put.body.discipline_view).toEqual({ enabled: false });
    const res = await needs(cwEng);
    expect(res.body.discipline).toEqual({ enabled: false, default: 'all' });
    // back on for the rest of the suite
    const put2 = await admin.api.call('put', `/settings/daily-plan`, { ...body, discipline_view: { enabled: true } }, { 'if-match': `"${put.body.version}"` });
    expect(put2.status).toBe(200);
  });
});
