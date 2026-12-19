import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, startApp, superDb } from './helpers';

/** Positions catalogue (decision 362, migrations 12310-12311): 34 positions, 12 profiles. */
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

const NEW_ROLES = [
  'SPONSOR', 'STEERING_CHAIR', 'STEERING_MEMBER', 'KEY_USER', 'KEY_SUPPLIER', 'PROJECT_ASSURANCE',
  'PMO_MANAGER', 'PMO_ANALYST', 'PMO_COORDINATOR', 'RISK_CHANGE_MANAGER', 'PROJECT_PLANNER',
  'COST_CONTROLLER', 'QUALITY_MANAGER', 'HSE_MANAGER',
];
// Acceptance and procurement/contracts are not seeded as new managers: these five
// existing counterparts already cover them (acceptance/handover, then procurement).
const COUNTERPARTS = ['HOTO_ENG', 'TE_TL', 'SITE_ENG_CW', 'PROC_TEAM', 'PROJ_SUPPORT'];
const NOT_SEEDED = [
  'PLANNING_COST_MANAGER', 'QUALITY_SAFETY_MANAGER',
  'ACCEPTANCE_MANAGER', 'PROCUREMENT_CONTRACTS_MANAGER',
];

describe('positions catalogue (12311)', () => {
  it('seeds exactly the 14 new positions and the 2 new profiles, PM and Project Support not duplicated', async () => {
    const roles = await db.query('SELECT code FROM roles WHERE code = ANY($1)', [NEW_ROLES]);
    expect(roles.rows.map((r: { code: string }) => r.code).sort()).toEqual([...NEW_ROLES].sort());
    const pm = await db.query("SELECT count(*)::int AS n FROM roles WHERE code IN ('PM', 'PROJ_SUPPORT')");
    expect(pm.rows[0].n).toBe(2);
    const profiles = await db.query(
      "SELECT code FROM permission_profiles WHERE code IN ('governance_approver', 'assurance_reviewer') ORDER BY code",
    );
    expect(profiles.rows.map((r: { code: string }) => r.code)).toEqual(['assurance_reviewer', 'governance_approver']);
    // split positions are separate, the combined/duplicated drafts are not seeded,
    // the five existing counterparts cover acceptance and procurement, and the
    // sponsor is the executive sponsor
    const absent = await db.query('SELECT code FROM roles WHERE code = ANY($1)', [NOT_SEEDED]);
    expect(absent.rows).toEqual([]);
    const counterparts = await db.query('SELECT code FROM roles WHERE code = ANY($1)', [COUNTERPARTS]);
    expect(counterparts.rows.map((r: { code: string }) => r.code).sort()).toEqual([...COUNTERPARTS].sort());
    const sponsor = await db.query("SELECT name_en, name_ar FROM roles WHERE code = 'SPONSOR'");
    expect(sponsor.rows).toEqual([{ name_en: 'Executive Sponsor', name_ar: 'الراعي التنفيذي' }]);
    // least privilege: no seeded position defaults to all regions / all modules
    const wide = await db.query(
      'SELECT code FROM roles WHERE code = ANY($1) AND (default_all_regions OR default_all_modules)', [NEW_ROLES],
    );
    expect(wide.rows).toEqual([]);
    // every new position carries a default profile (registration can bind to it at once)
    const bare = await db.query(
      'SELECT code FROM roles WHERE code = ANY($1) AND default_profile_id IS NULL', [NEW_ROLES],
    );
    expect(bare.rows).toEqual([]);
  });

  it('comment and recommend are independent: assurance has them and no approve or entry; governance approves', async () => {
    const grants = await db.query(
      `SELECT p.code, g.action::text AS action FROM permission_profiles p
       JOIN permission_grants g ON g.profile_id = p.id
       WHERE p.code IN ('governance_approver', 'assurance_reviewer') AND g.module_key = 'approvals'`,
    );
    const by = (code: string) => grants.rows.filter((r: { code: string }) => r.code === code).map((r: { action: string }) => r.action);
    expect(by('assurance_reviewer')).toEqual(expect.arrayContaining(['view', 'comment', 'recommend']));
    expect(by('assurance_reviewer')).not.toContain('approve');
    expect(by('assurance_reviewer')).not.toContain('create');
    expect(by('assurance_reviewer')).not.toContain('edit');
    expect(by('governance_approver')).toEqual(expect.arrayContaining(['view', 'comment', 'recommend', 'approve']));
    const { api } = await adminApi(app, db);
    const cat = await api.call('get', '/permissions/catalogue');
    expect(cat.status).toBe(200);
    expect(cat.body.actions).toEqual(expect.arrayContaining(['comment', 'recommend', 'approve']));
    // every seeded grant stays inside the catalogue: no comment/recommend/export
    // on a module whose catalogue entry does not offer it (screen grants take
    // their parent module's actions)
    const all = await db.query(
      `SELECT g.module_key, g.action::text AS action FROM permission_profiles p
       JOIN permission_grants g ON g.profile_id = p.id
       WHERE p.code IN ('governance_approver', 'assurance_reviewer')`,
    );
    const allowed = new Map<string, Set<string>>(
      (cat.body.modules as { key: string; actions: string[] }[]).map((m) => [m.key, new Set(m.actions)]),
    );
    const outside = (all.rows as { module_key: string; action: string }[]).filter((r) => {
      const key = allowed.has(r.module_key) ? r.module_key : r.module_key.split('.')[0]!;
      return !allowed.get(key)?.has(r.action);
    });
    expect(outside).toEqual([]);
  });

  it('dashboard by position: committee and PMO open all tabs, CW/TE leads their own part only', async () => {
    const tabs = await db.query(
      "SELECT code, dashboard_tabs FROM roles WHERE code IN ('STEERING_CHAIR', 'PMO_MANAGER', 'CW_TL', 'TE_TL')",
    );
    const by = Object.fromEntries(tabs.rows.map((r: { code: string; dashboard_tabs: string[] }) => [r.code, [...r.dashboard_tabs].sort()]));
    expect(by.STEERING_CHAIR).toEqual(['cw', 'pmo', 'te']);
    expect(by.PMO_MANAGER).toEqual(['cw', 'pmo', 'te']);
    expect(by.CW_TL).toEqual(['cw']);
    expect(by.TE_TL).toEqual(['te']);
  });

  it('local registration bound to a position is atomic and takes its permissions at once', async () => {
    const { api } = await adminApi(app, db);
    const role = await db.query("SELECT id FROM roles WHERE code = 'PMO_COORDINATOR'");
    // no default scope yet: registration refuses instead of inheriting all regions/modules
    const refusedEmail = `pos-refused-${Date.now()}@example.test`;
    const refused = await api.call('post', '/users', {
      display_name: 'No Scope', email: refusedEmail, role_id: role.rows[0].id, permission_level: 'entry',
      reason: 'register with position',
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    const refusedLeft = await db.query('SELECT count(*)::int AS n FROM users WHERE email = $1', [refusedEmail]);
    expect(refusedLeft.rows[0].n).toBe(0);
    // the admin explicitly sets the position default scope in Settings, then it flows
    const roleView = await api.call('get', `/roles/${role.rows[0].id}`);
    const scoped = await api.call('patch', `/roles/${role.rows[0].id}`, {
      default_region_ids: [1], default_module_keys: ['dashboard'], reason: 'set position default scope for the test',
    }, { 'If-Match': String(roleView.headers['etag']) });
    expect(scoped.status).toBe(200);
    const email = `pos-${Date.now()}@example.test`;
    const res = await api.call('post', '/users', {
      display_name: 'Position Bound', email, role_id: role.rows[0].id, permission_level: 'entry',
      reason: 'register with position',
    });
    expect(res.status).toBe(201);
    const asg = await db.query(
      `SELECT a.permission_level::text AS level, p.code AS profile FROM user_role_assignments a
       JOIN roles r ON r.id = a.role_id
       LEFT JOIN user_role_assignment_profiles ap ON ap.assignment_id = a.id
       LEFT JOIN permission_profiles p ON p.id = ap.profile_id
       WHERE a.user_id = $1 AND r.code = 'PMO_COORDINATOR'`,
      [res.body.user.id],
    );
    expect(asg.rows).toEqual([{ level: 'entry', profile: 'data_entry' }]);

    // a refused position leaves no half-registered user behind
    const badEmail = `pos-bad-${Date.now()}@example.test`;
    const bad = await api.call('post', '/users', {
      display_name: 'No Position', email: badEmail,
      role_id: '00000000-0000-4000-8000-000000000000', reason: 'register with missing position',
    });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    const left = await db.query('SELECT count(*)::int AS n FROM users WHERE email = $1', [badEmail]);
    expect(left.rows[0].n).toBe(0);
  });

  it('impact preview and safe delete: referenced position/profile refused, unreferenced deleted', async () => {
    const { api } = await adminApi(app, db);
    const pm = await db.query("SELECT id FROM roles WHERE code = 'PM'");
    const impact = await api.call('get', `/roles/${pm.rows[0].id}/impact`);
    expect(impact.status).toBe(200);
    expect(impact.body.role.code).toBe('PM');
    expect(typeof impact.body.can_delete).toBe('boolean');

    const created = await api.call('post', '/roles', {
      code: `POS_DEL_${Date.now() % 100000}`, name_en: 'Disposable position', can_hold_matrix_levels: false,
      default_region_ids: [1], default_module_keys: ['dashboard'], reason: 'disposable position',
    });
    expect(created.status).toBe(201);
    const del = await api.call('delete', `/roles/${created.body.id}`, { reason: 'no longer needed' });
    expect(del.status).toBe(204);
    const gone = await db.query('SELECT count(*)::int AS n FROM roles WHERE id = $1', [created.body.id]);
    expect(gone.rows[0].n).toBe(0);

    const gov = await db.query("SELECT id FROM permission_profiles WHERE code = 'governance_approver'");
    const pImpact = await api.call('get', `/permission-profiles/${gov.rows[0].id}/impact`);
    expect(pImpact.status).toBe(200);
    expect(pImpact.body.can_delete).toBe(false); // role defaults reference it
    const pDel = await api.call('delete', `/permission-profiles/${gov.rows[0].id}`, { reason: 'try delete in use' });
    expect(pDel.status).toBeGreaterThanOrEqual(400);
    const still = await db.query("SELECT count(*)::int AS n FROM permission_profiles WHERE code = 'governance_approver'");
    expect(still.rows[0].n).toBe(1);
  });
});
