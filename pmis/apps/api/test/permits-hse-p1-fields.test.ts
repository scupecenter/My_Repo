import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { adminApi, grantProfile, loggedIn, makeUser, startApp, superDb } from './helpers';

/** Migration 4136 (records review P1): permits & HSE permit document, issuing authority and fee, renewal link and reminder,
 * and the N/A approver as a user. The PTW checks are already the Settings list EHSCheck (056). */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('permits & HSE P1 fields (4136)', () => {
  it('seeds the new permit fields with their types and sections', async () => {
    const f = await db.query(
      `SELECT code, field_type, section FROM register_fields WHERE register_key = 'permits_hse' AND code IN
       ('issuing_authority','permit_fee','fee_receipt_ref','permit_file','renewal_of','renewal_reminder_date','na_approved_by_user') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r]));
    expect(Object.keys(by).sort()).toEqual(['fee_receipt_ref', 'issuing_authority', 'na_approved_by_user', 'permit_fee', 'permit_file', 'renewal_of', 'renewal_reminder_date']);
    expect(by.permit_fee.field_type).toBe('number');
    expect(by.permit_file.field_type).toBe('file');
    expect(by.na_approved_by_user.field_type).toBe('user');
    expect(by.issuing_authority.section).toBe('Permit');
    expect(by.renewal_of.section).toBe('Validity');
  });

  it('links a renewal to the permit it renews and leaves the PTW checks on EHSCheck', async () => {
    const l = await db.query(
      `SELECT target_register, same_site, label_fields, enforce FROM register_links WHERE register_key = 'permits_hse' AND field_code = 'renewal_of'`,
    );
    expect(l.rows).toEqual([{ target_register: 'permits_hse', same_site: true, label_fields: ['permit_type', 'status'], enforce: false }]);
    const c = await db.query(`SELECT list_catalogue FROM register_fields WHERE register_key = 'permits_hse' AND code = 'jsa_tra'`);
    expect(c.rows).toEqual([{ list_catalogue: 'EHSCheck' }]);
  });
});

describe('EHS / Permit to Work completion (4136)', () => {
  it('seeds the three registers with their lists, fields and matrix holders', async () => {
    const regs = await db.query(
      `SELECT register_key, approval_levels, site_scoped FROM register_definitions
        WHERE register_key IN ('permit_to_work','ehs_certificates','ppe_issues') ORDER BY register_key`,
    );
    expect(regs.rows).toEqual([
      { register_key: 'ehs_certificates', approval_levels: 2, site_scoped: true },
      { register_key: 'permit_to_work', approval_levels: 2, site_scoped: true },
      { register_key: 'ppe_issues', approval_levels: 2, site_scoped: true },
    ]);
    const lists = await db.query(
      `SELECT catalogue_code, code FROM list_values WHERE catalogue_code = 'PTWWorkType' ORDER BY sort_order`,
    );
    expect(lists.rows.map((r) => r.code)).toContain('TowerClimb');
    expect(lists.rows.map((r) => r.code)).toContain('Electrical');
    const f = await db.query(
      `SELECT code, field_type, list_catalogue FROM register_fields WHERE register_key = 'permit_to_work'
        AND code IN ('work_type','requested_by','approver','toolbox_talk','ppe_verified','certificates_verified') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r]));
    expect(by.work_type.list_catalogue).toBe('PTWWorkType');
    expect(by.toolbox_talk.list_catalogue).toBe('EHSCheck');
    expect(by.requested_by.field_type).toBe('user');
    expect(by.approver.field_type).toBe('user');
    const cells = await db.query(
      `SELECT count(*)::int AS n FROM matrix_cells c JOIN matrix_cell_assignees a ON a.cell_id = c.id
        WHERE c.register_key IN ('permit_to_work','ehs_certificates','ppe_issues') AND c.level IN (1, 3)`,
    );
    expect(cells.rows[0].n).toBeGreaterThanOrEqual(6);
  });

  it('declares the relations and the ehs.ptw setting with separation on', async () => {
    const l = await db.query(
      `SELECT field_code, target_register FROM register_links WHERE register_key = 'permit_to_work' ORDER BY field_code`,
    );
    expect(Object.fromEntries(l.rows.map((r) => [r.field_code, r.target_register]))).toEqual({
      certificate_ref: 'ehs_certificates',
      permit_ref: 'permits_hse',
      ppe_ref: 'ppe_issues',
      team_ref: 'contractors',
      work_order_ref: 'procurement',
    });
    const s = await db.query(`SELECT value FROM settings WHERE key = 'ehs.ptw'`);
    expect(s.rows[0].value.require_separation).toBe(true);
    expect(s.rows[0].value.max_validity_days).toBe(7);
    const radar = await db.query(`SELECT value -> 'registers' AS r FROM settings WHERE key = 'expiry.radar'`);
    expect(radar.rows[0].r.permit_to_work.field).toBe('valid_to');
    expect(radar.rows[0].r.ehs_certificates.field).toBe('expiry_date');
    expect(radar.rows[0].r.ppe_issues.field).toBe('inspection_due');
  });

  it('installs the guard and notice triggers and the live dashboard reading', async () => {
    const trg = await db.query(
      `SELECT tgname FROM pg_trigger WHERE tgname IN ('b_ehs_ptw_guard','z_ehs_ptw_notify') AND NOT tgisinternal ORDER BY tgname`,
    );
    expect(trg.rows.map((r) => r.tgname)).toEqual(['b_ehs_ptw_guard', 'z_ehs_ptw_notify']);
    const dash = await db.query(`SELECT ehs_ptw_dashboard() AS d`);
    expect(dash.rows[0].d).toHaveProperty('ptw_active');
    expect(dash.rows[0].d).toHaveProperty('certificates_expired');
    expect(dash.rows[0].d).toHaveProperty('ppe_inspection_due_30d');
  });
});

describe('EHS / Permit to Work cycle completion (4136)', () => {
  it('seeds hazards, controls, crew, executor and extension fields', async () => {
    const f = await db.query(
      `SELECT code, field_type, section FROM register_fields WHERE register_key = 'permit_to_work'
        AND code IN ('hazards','controls','crew_members','executor','started_date','suspend_reason',
                     'extension_reason','extension_approved_by','extension_count') ORDER BY code`,
    );
    expect(f.rows.map((r) => r.code)).toEqual([
      'controls', 'crew_members', 'executor', 'extension_approved_by', 'extension_count',
      'extension_reason', 'hazards', 'started_date', 'suspend_reason',
    ]);
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r]));
    expect(by.executor.field_type).toBe('user');
    expect(by.extension_approved_by.field_type).toBe('user');
    expect(by.hazards.section).toBe('Checks');
    const s = await db.query(`SELECT value FROM settings WHERE key = 'ehs.ptw'`);
    expect(s.rows[0].value.require_executor_separation).toBe(true);
    expect(s.rows[0].value.allow_extension).toBe(true);
    expect(s.rows[0].value.max_extensions).toBe(2);
  });

  it('dashboard counts expired-open permits and extensions', async () => {
    const dash = await db.query(`SELECT ehs_ptw_dashboard() AS d`);
    expect(dash.rows[0].d).toHaveProperty('ptw_expired_open');
    expect(dash.rows[0].d).toHaveProperty('ptw_extensions');
    const draft = await db.query(
      `SELECT pg_get_functiondef('public.ehs_ptw_guard()'::regprocedure) AS def`,
    );
    expect(draft.rows[0].def).toContain('invalid_transition');
    expect(draft.rows[0].def).toContain('extension_approved_by');
    expect(draft.rows[0].def).toContain('require_executor_separation');
  });
});

describe('EHS / Permit to Work wiring (4136, ISDP-06)', () => {
  it('scopes the live reading by region: an empty scope counts nothing, and the card joins the catalogue', async () => {
    const none = await db.query(`SELECT ehs_ptw_dashboard(ARRAY[]::int[], ARRAY[]::int[], ARRAY[]::int[]) AS d`);
    expect(none.rows[0].d).toEqual({
      ptw_by_status: [], ptw_active: 0, ptw_stop_work: 0, ptw_expired_open: 0, ptw_extensions: 0, ptw_expiring_7d: 0,
      certificates_expiring_30d: 0, certificates_expired: 0, ppe_inspection_due_30d: 0,
    });
    const cat = await db.query(`SELECT dashboard_settings_catalogue() AS c`);
    const codes = (cat.rows[0].c.cards as { code: string }[]).map((c) => c.code);
    expect(codes).toContain('ehs_ptw');
    const draft = await db.query(`SELECT ehs_ptw_ai_draft(gen_random_uuid(), ARRAY[1]::int[]) AS d`);
    expect(draft.rows[0].d).toBeNull();
  });

  it('serves the card read-only to a dashboard reader and refuses a caller without dashboard.view', async () => {
    const { api } = await adminApi(app, db);
    const ok = await api.call('get', '/dashboard/ehs-ptw');
    expect(ok.status).toBe(200);
    expect(ok.body.available).toBe(true);
    expect(ok.body).toHaveProperty('ptw_active');
    expect(ok.body).toHaveProperty('ptw_expired_open');
    expect(ok.body).toHaveProperty('ptw_extensions');
    expect(ok.body).toHaveProperty('certificates_expired');
    expect(ok.body).toHaveProperty('ppe_inspection_due_30d');
    const noDash = await makeUser(db);
    await grantProfile(db, noDash.id, [['sites', 'view']]);
    const plain = await loggedIn(app, noDash);
    const denied = await plain.call('get', '/dashboard/ehs-ptw');
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('module_forbidden');
  });

  it('answers the AI/Ask draft read-only: unknown permit 404, malformed id 422, nothing approved', async () => {
    const { api } = await adminApi(app, db);
    const missing = await api.call('get', '/dashboard/ehs-ptw/ai-draft/00000000-0000-4000-8000-000000000000');
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('not_found');
    const bad = await api.call('get', '/dashboard/ehs-ptw/ai-draft/not-a-uuid');
    expect(bad.status).toBe(422);
  });
});
