import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, startApp, superDb } from './helpers';

/**
 * O&M PR 2/8 (migration 999721): Site Hub hierarchy (parent/root/node_class/
 * customer_id -> external_parties type customer), the append-only
 * custody_transfers ledger keyed by (site_id, discipline) with the
 * contract_owner / operational_custody axes and latest state, om.* settings in
 * settings_registry, O&M role seeds with dynamic-role constraints and
 * admin/break-glass escalation guards, LEGACY_UNVERIFIED / DELIVERY defaults,
 * FORCE RLS. project_id is unchanged and there is no parallel site/roles table.
 */
const sql = readFileSync(resolve(__dirname, '../../../db/sql/999721_om_site_hierarchy_custody.sql'), 'utf8');
const mirror = readFileSync(
  resolve(__dirname, '../prisma/migrations/999721_om_site_hierarchy_custody/migration.sql'), 'utf8');

describe('om hierarchy/custody migration text (999721)', () => {
  it('the Prisma copy is byte-identical to the db/sql mirror', () => {
    expect(mirror).toBe(sql);
  });
  it('forces RLS, grants no custody table right to the app roles, and never rewrites project_id', () => {
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).not.toMatch(/GRANT[^;]*ON public\.custody_transfers TO (pmis_app|sham_app)/);
    expect(sql).not.toMatch(/UPDATE public\.sites SET[^;]*project_id\s*=/);
    expect(sql).toMatch(/LEGACY_UNVERIFIED/);
    expect(sql).not.toMatch(/DROP\s+TRIGGER/i);
    expect(sql).toMatch(/HUB_SITE/);
    expect(sql).toMatch(/CUSTOMER_SITE/);
    expect(sql).toMatch(/'DELIVERY'/);
  });
});

let app: NestExpressApplication;
let db: Pg;
let adminId = '';
const tag = Date.now().toString(36).toUpperCase();
let customerId = '';
let contractorId = '';
let rootSite = '';
let childSite = '';
let otherProjectSite = '';

async function makeSite(code: string, projectId: string | null): Promise<string> {
  const wf = (await db.query('SELECT workflow_version_id FROM sites LIMIT 1')).rows[0]?.workflow_version_id;
  const r = await db.query(
    `INSERT INTO sites (site_code, name, region_id, project_id, workflow_version_id)
     VALUES ($1, $2, 1, $3, $4) RETURNING id, root_site_id, node_class, hierarchy_verification, om_custody_phase`,
    [code, `OM ${code}`, projectId, wf]);
  // Legacy default on every new site: own root, LEGACY_UNVERIFIED, DELIVERY.
  expect(r.rows[0].root_site_id).toBe(r.rows[0].id);
  expect(r.rows[0].node_class).toBe('root');
  expect(r.rows[0].hierarchy_verification).toBe('LEGACY_UNVERIFIED');
  expect(r.rows[0].om_custody_phase).toBe('DELIVERY');
  return r.rows[0].id;
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const admin = await makeAdmin(db);
  adminId = admin.id;
  customerId = (await db.query(
    "INSERT INTO external_parties (name, type) VALUES ($1, 'customer') RETURNING id",
    [`OM Customer ${tag}`])).rows[0].id;
  contractorId = (await db.query(
    "INSERT INTO external_parties (name, type) VALUES ($1, 'cw_contractor') RETURNING id",
    [`OM Contractor ${tag}`])).rows[0].id;
  const proj = (await db.query(
    "INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'om hierarchy', 1) RETURNING id",
    [`OMH${tag}`])).rows[0].id;
  const proj2 = (await db.query(
    "INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'om hierarchy other', 1) RETURNING id",
    [`OMX${tag}`])).rows[0].id;
  rootSite = await makeSite(`OMR${tag}`, proj);
  childSite = await makeSite(`OMC${tag}`, proj);
  otherProjectSite = await makeSite(`OMO${tag}`, proj2);
});

afterAll(async () => {
  await db.query("UPDATE settings SET value = jsonb_set(value, '{enabled}', 'false') WHERE key = 'om.enabled'");
  await db.query('RESET ROLE').catch(() => undefined);
  await app.close();
  await db.end();
});

describe('om site hierarchy (999721)', () => {
  it('om.* settings are registered and off by default', async () => {
    const reg = await db.query(
      "SELECT key, owner_door FROM settings_registry WHERE key LIKE 'om.%' ORDER BY key");
    expect(reg.rows.map((r: { key: string }) => r.key)).toEqual(expect.arrayContaining(
      ['om.auto_route_dlp_fault_to_contractor', 'om.cost_class_rules', 'om.custody',
       'om.default_dlp_months', 'om.default_transfer_trigger', 'om.dlp_expiry_alert_days',
       'om.enable_customer_sites_hierarchy', 'om.enabled',
       'om.fac_requires_zero_critical_snags', 'om.hierarchy', 'om.roles',
       'om.work_types_catalog', 'om.workspace_default_by_role']));
    for (const r of reg.rows.filter((x: { key: string }) => [
      'om.auto_route_dlp_fault_to_contractor', 'om.cost_class_rules', 'om.custody',
      'om.default_dlp_months', 'om.default_transfer_trigger', 'om.dlp_expiry_alert_days',
      'om.enable_customer_sites_hierarchy', 'om.enabled',
      'om.fac_requires_zero_critical_snags', 'om.hierarchy', 'om.roles',
      'om.work_types_catalog', 'om.workspace_default_by_role'].includes(x.key))) {
      expect(r.owner_door).toBe('admin_save_om_settings');
    }
    const en = await db.query("SELECT value ->> 'enabled' AS e FROM settings WHERE key = 'om.enabled'");
    expect(en.rows[0].e).toBe('false');
  });

  it('doors fail closed while om.enabled is off', async () => {
    await db.query("SELECT set_config('app.user_id', $1, false)", [adminId]);
    await expect(db.query(
      "SELECT om_site_hierarchy_set($1, NULL, 'root', $2, true, 'verify root')",
      [rootSite, customerId])).rejects.toThrow(/switched off|action_forbidden/);
    await db.query("UPDATE settings SET value = jsonb_set(value, '{enabled}', 'true') WHERE key = 'om.enabled'");
  });

  it('hierarchy set derives root, verifies the customer root, and the child inherits the customer', async () => {
    await db.query("SELECT set_config('app.user_id', $1, false)", [adminId]);
    const root = (await db.query(
      "SELECT om_site_hierarchy_set($1, NULL, 'root', $2, true, 'verify customer root') AS j",
      [rootSite, customerId])).rows[0].j;
    expect(root.hierarchy_verification).toBe('VERIFIED');
    expect(root.customer_id).toBe(customerId);
    const child = (await db.query(
      "SELECT om_site_hierarchy_set($1, $2, 'site', NULL, true, 'attach child') AS j",
      [childSite, rootSite])).rows[0].j;
    expect(child.root_site_id).toBe(rootSite);
    expect(child.effective_customer_id).toBe(customerId);
    expect(child.project_id).toBe(root.project_id);
  });

  it('negative: a non-customer party, a cycle and a cross-project parent are refused', async () => {
    await expect(db.query(
      'UPDATE sites SET customer_id = $2 WHERE id = $1', [rootSite, contractorId],
    )).rejects.toThrow(/type customer/);
    await expect(db.query(
      'UPDATE sites SET parent_site_id = $2, node_class = $3 WHERE id = $1',
      [rootSite, childSite, 'branch'])).rejects.toThrow(/cycle/);
    await expect(db.query(
      'UPDATE sites SET parent_site_id = $2, node_class = $3 WHERE id = $1',
      [childSite, otherProjectSite, 'site'])).rejects.toThrow(/same project/);
    await expect(db.query(
      "UPDATE external_parties SET type = 'other' WHERE id = $1", [customerId],
    )).rejects.toThrow(/cannot be re-typed/);
  });

  it('negative: the app role cannot write hierarchy columns or read the custody ledger directly', async () => {
    await db.query('SET ROLE sham_app');
    try {
      await expect(db.query(
        'UPDATE sites SET parent_site_id = NULL WHERE id = $1', [childSite])).rejects.toThrow();
      await expect(db.query('SELECT * FROM custody_transfers LIMIT 1')).rejects.toThrow();
      await expect(db.query('SELECT * FROM custody_current LIMIT 1')).rejects.toThrow();
    } finally {
      await db.query('RESET ROLE');
    }
    const forced = await db.query(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class
        WHERE oid = 'public.custody_transfers'::regclass`);
    expect(forced.rows[0].relrowsecurity).toBe(true);
    expect(forced.rows[0].relforcerowsecurity).toBe(true);
  });
});

describe('om custody ledger (999721)', () => {
  it('default state is LEGACY_UNVERIFIED / DELIVERY, then latest transfer wins per site+discipline', async () => {
    await db.query("SELECT set_config('app.user_id', $1, false)", [adminId]);
    const before = (await db.query(
      "SELECT om_custody_state_json($1, 'all') AS j", [childSite])).rows[0].j;
    expect(before.is_default).toBe(true);
    expect(before.verification).toBe('LEGACY_UNVERIFIED');
    expect(before.custody_phase).toBe('DELIVERY');

    const first = (await db.query(
      `SELECT om_custody_transfer_record($1, 'all', $2, $3, 'OM', 'VERIFIED', now(),
              'PAC-OM-1', NULL, 'handover to O&M') AS j`,
      [childSite, customerId, contractorId])).rows[0].j;
    expect(first.contract_owner_party_id).toBe(customerId);
    expect(first.operational_custody_party_id).toBe(contractorId);
    expect(first.custody_phase).toBe('OM');

    const second = (await db.query(
      `SELECT om_custody_transfer_record($1, 'all', $2, $2, 'OM', 'VERIFIED', now(),
              'PAC-OM-2', NULL, 'operational custody to customer') AS j`,
      [childSite, customerId])).rows[0].j;
    expect(second.operational_custody_party_id).toBe(customerId);
    expect(second.prev_operational_custody_party_id).toBe(contractorId);
    expect(second.transfer_id).not.toBe(first.transfer_id);

    const site = await db.query(
      'SELECT om_custody_phase, hierarchy_verification FROM sites WHERE id = $1', [childSite]);
    expect(site.rows[0].om_custody_phase).toBe('OM');
  });

  it('negative: OM without operational party or evidence, unknown discipline, append-only', async () => {
    await expect(db.query(
      `SELECT om_custody_transfer_record($1, 'civil', $2, NULL, 'OM', 'VERIFIED', now(),
              'EV-1', NULL, 'missing operational')`,
      [childSite, customerId])).rejects.toThrow(/operational/);
    await expect(db.query(
      `SELECT om_custody_transfer_record($1, 'civil', $2, $3, 'OM', 'VERIFIED', now(),
              NULL, NULL, 'missing evidence')`,
      [childSite, customerId, contractorId])).rejects.toThrow(/Evidence/);
    await expect(db.query(
      `SELECT om_custody_transfer_record($1, 'nope', $2, $3, 'DELIVERY', 'LEGACY_UNVERIFIED', now(),
              NULL, NULL, 'bad discipline')`,
      [childSite, customerId, contractorId])).rejects.toThrow(/discipline/);
    await expect(db.query(
      "UPDATE custody_transfers SET reason = 'rewritten' WHERE site_id = $1", [childSite],
    )).rejects.toThrow(/append-only/);
    await expect(db.query(
      'DELETE FROM custody_transfers WHERE site_id = $1', [childSite],
    )).rejects.toThrow(/append-only/);
  });
});

describe('om roles and escalation guards (999721)', () => {
  it('O&M roles are seeded least-privilege with narrow profiles and modules', async () => {
    const roles = await db.query(
      `SELECT r.code, r.default_all_regions, r.default_all_modules, p.code AS profile
         FROM roles r LEFT JOIN permission_profiles p ON p.id = r.default_profile_id
        WHERE r.code LIKE 'OM\\_%' ORDER BY r.code`);
    expect(roles.rows.map((r: { code: string }) => r.code)).toEqual(
      ['OM_CUSTODY_OFFICER', 'OM_DISPATCHER', 'OM_ENGINEER', 'OM_MANAGER', 'OM_TECHNICIAN', 'OM_VIEWER']);
    for (const r of roles.rows) {
      expect(r.default_all_regions).toBe(false);
      expect(r.default_all_modules).toBe(false);
      expect(String(r.profile)).toMatch(/^om_/);
    }
    const grants = await db.query(
      `SELECT g.action::text AS action, g.module_key FROM permission_grants g
         JOIN permission_profiles p ON p.id = g.profile_id WHERE p.code LIKE 'om\\_%'`);
    for (const g of grants.rows) {
      expect(g.module_key).toBe('sites');
      expect(['administer', 'manage_users', 'view_security_log', 'delete', 'export']).not.toContain(g.action);
    }
  });

  it('negative: dynamic OM role/profile cannot escalate to admin', async () => {
    await expect(db.query(
      `INSERT INTO roles (code, name_en, default_all_regions) VALUES ($1, 'bad om', true)`,
      [`OM_BAD_${tag}`])).rejects.toThrow(/all regions/);
    const prof = (await db.query(
      "SELECT id FROM permission_profiles WHERE code = 'om_viewer'")).rows[0].id;
    await expect(db.query(
      "INSERT INTO permission_grants (profile_id, module_key, action) VALUES ($1, 'sites', 'administer')",
      [prof])).rejects.toThrow(/may not gain/);
    await expect(db.query(
      "INSERT INTO permission_grants (profile_id, module_key, action) VALUES ($1, 'admin', 'view')",
      [prof])).rejects.toThrow(/may not gain/);
    const sysAdmin = (await db.query(
      "SELECT id FROM permission_profiles WHERE code = 'system_admin'")).rows[0]?.id;
    if (sysAdmin) {
      await expect(db.query(
        'UPDATE roles SET default_profile_id = $2 WHERE code = $1', ['OM_VIEWER', sysAdmin],
      )).rejects.toThrow(/admin profile/);
    }
  });

  it('negative: break-glass and System Admin separation both ways', async () => {
    const omRole = (await db.query("SELECT id FROM roles WHERE code = 'OM_ENGINEER'")).rows[0].id;
    const bg = await makeUser(db, { assigned: false, status: 'active' });
    await db.query('UPDATE users SET is_break_glass = true WHERE id = $1', [bg.id]);
    await expect(db.query(
      'INSERT INTO user_role_assignments (user_id, role_id) VALUES ($1, $2)', [bg.id, omRole],
    )).rejects.toThrow(/break-glass/);
    const admins = (await db.query(
      'SELECT id FROM groups WHERE is_system_admins LIMIT 1')).rows[0]?.id;
    if (admins) {
      await expect(db.query(
        'INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)', [admins, bg.id],
      )).rejects.toThrow(/break-glass/);
      // A System Admin may not take an OM assignment.
      await expect(db.query(
        'INSERT INTO user_role_assignments (user_id, role_id) VALUES ($1, $2)', [adminId, omRole],
      )).rejects.toThrow(/System Admin/);
    }
    // An OM holder may not become break-glass, nor hold an all-* assignment.
    const holder = await makeUser(db, { assigned: false, status: 'active' });
    await db.query(
      'INSERT INTO user_role_assignments (user_id, role_id) VALUES ($1, $2)', [holder.id, omRole]);
    await expect(db.query(
      'UPDATE users SET is_break_glass = true WHERE id = $1', [holder.id],
    )).rejects.toThrow(/break-glass/);
    await expect(db.query(
      'INSERT INTO user_role_assignments (user_id, role_id, all_regions) VALUES ($1, $2, true)',
      [holder.id, omRole])).rejects.toThrow(/explicitly/);
    if (admins) {
      await expect(db.query(
        'INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)', [admins, holder.id],
      )).rejects.toThrow(/System Admins/);
    }
  });
});

describe('om hub/customer classes and position seeds (999721)', () => {
  it('HUB_SITE root with a CUSTOMER_SITE child keeps root/customer/project', async () => {
    await db.query("SELECT set_config('app.user_id', $1, false)", [adminId]);
    const hub = (await db.query(
      "SELECT om_site_hierarchy_set($1, NULL, 'HUB_SITE', $2, true, 'hub root') AS j",
      [rootSite, customerId])).rows[0].j;
    expect(hub.node_class).toBe('HUB_SITE');
    expect(hub.root_site_id).toBe(rootSite);
    const cust = (await db.query(
      "SELECT om_site_hierarchy_set($1, $2, 'CUSTOMER_SITE', NULL, true, 'customer site') AS j",
      [childSite, rootSite])).rows[0].j;
    expect(cust.node_class).toBe('CUSTOMER_SITE');
    expect(cust.root_site_id).toBe(rootSite);
    expect(cust.effective_customer_id).toBe(customerId);
    expect(cust.project_id).toBe(hub.project_id);
  });
  it('the position seeds exist: six OM roles, six om profiles, four named positions', async () => {
    const roles = await db.query("SELECT count(*)::int AS n FROM roles WHERE code LIKE 'OM\\_%'");
    const profiles = await db.query("SELECT count(*)::int AS n FROM permission_profiles WHERE code LIKE 'om\\_%'");
    expect(roles.rows[0].n).toBe(6);
    expect(profiles.rows[0].n).toBe(6);
    const named = await db.query(
      `SELECT code, can_hold_matrix_levels FROM roles
        WHERE code IN ('DLP_COORDINATOR', 'DELIVERY_PM', 'EXECUTING_CONTRACTOR', 'EXTERNAL_CUSTOMER')
        ORDER BY code`);
    expect(named.rows.map((r: { code: string }) => r.code)).toEqual(
      ['DELIVERY_PM', 'DLP_COORDINATOR', 'EXECUTING_CONTRACTOR', 'EXTERNAL_CUSTOMER']);
    for (const r of named.rows.filter((x: { code: string }) =>
      ['EXECUTING_CONTRACTOR', 'EXTERNAL_CUSTOMER'].includes(x.code))) {
      expect(r.can_hold_matrix_levels).toBe(false);
    }
  });
});
