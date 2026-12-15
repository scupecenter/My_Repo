import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/**
 * Migration 9636 (PMO-12): the contract lifecycle — draft -> award -> active -> amendments -> renewal -> closure.
 * New tables only; the contractor records, sites and finance advances it links to are read, never rebuilt.
 */
let app: NestExpressApplication;
let db: PgClient;
let uiLock: PgClient;
let admin: Actor;

const iso = (daysFromNow: number) => {
  const d = new Date(Date.now() + daysFromNow * 86400000);
  return d.toISOString().slice(0, 10);
};
const REF = 'CL-TEST-9636-1';
const REF2 = 'CL-TEST-9636-2';
const REFS = [REF, REF2, 'CL-TEST-9636-3', 'CL-TEST-9636-4', 'CL-TEST-9636-5', 'CL-TEST-9636-6', 'CL-TEST-9636-7'];
let contractorRecordId: string | null = null;
const LIFECYCLE_SEED = { enabled: true, expiry_warn_days: 30, renewal_warn_days: 45, critical_days: 14, default_currency: 'LYD', amendment_approval_levels: 1, require_reason: true };

beforeAll(async () => {
  // Serialise with the other suites that write the shared ui.features row (see helpers).
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
}, 600_000);   // waiting for the ui.features lock can outlast the 120 s hook timeout
afterAll(async () => {
  await db.query('DELETE FROM pmo_contracts WHERE contract_ref = ANY($1)', [REFS]);
  if (contractorRecordId) await db.query('DELETE FROM register_records WHERE entity_id = $1', [contractorRecordId]);
  await db.end();
  await app.close();
  await releaseUiFeaturesLock(uiLock);
});

describe('contract lifecycle (9636)', () => {
  it('creates the lifecycle objects and the two ui.features sections', async () => {
    const tables = await db.query(`SELECT count(*)::int AS n FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name IN ('pmo_contracts', 'pmo_contract_amendments', 'pmo_contract_events')`);
    expect(tables.rows[0].n).toBe(3);
    const en = await db.query(`SELECT count(*)::int AS n FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'pmo_contract_state'`);
    expect(en.rows[0].n).toBe(8);
    const fns = await db.query(`SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname IN ('pmo_contract_allowed_transition', 'pmo_contract_transition_check',
        'pmo_contract_touch', 'pmo_contract_renewal_due_default', 'pmo_contract_amendment_apply', 'pmo_contract_closed_guard')`);
    expect(fns.rows[0].n).toBe(6);
    // The events history is append-only for the app role: read and insert policies only.
    const pol = await db.query(`SELECT cmd FROM pg_policies WHERE schemaname = 'public' AND tablename = 'pmo_contract_events' AND 'sham_app' = ANY(roles) ORDER BY cmd`);
    expect(pol.rows.map((r: { cmd: string }) => r.cmd)).toEqual(['INSERT', 'SELECT']);
    const view = await db.query(`SELECT count(*)::int AS n FROM information_schema.views
      WHERE table_schema = 'public' AND table_name = 'pmo_contract_expiry_alerts'`);
    expect(view.rows[0].n).toBe(1);
    const nav = await db.query(`SELECT 1 FROM nav_item_catalogue WHERE key = 'contract_lifecycle'`);
    expect(nav.rowCount).toBe(1);
    // ui_features_json() needs a signed-in actor: begin the verified session context on this connection first.
    await db.query('BEGIN');
    await beginAs(db, admin.user.id);
    const seed = await db.query(`SELECT ui_features_json() -> 'sections' -> 'contract_lifecycle' AS cl,
      ui_features_json() -> 'sections' ? 'pmo' AS has_pmo`);
    expect(seed.rows[0].cl).toMatchObject({ enabled: true, expiry_warn_days: 30, renewal_warn_days: 45, critical_days: 14 });
    // No local pmo section: the PMO type is owned by #3865's settings key, read as a consumer only.
    expect(seed.rows[0].has_pmo).toBe(false);
    await db.query('COMMIT');
  });

  it('validates the contract_lifecycle and pmo sections: closed, complete, known keys and ranges', async () => {
    const bad = await putUiFeatures(admin, { sections: { contract_lifecycle: { expiry_warn_days: 0, renewal_warn_days: 400, nope: 1 } }, reason: 'Bad lifecycle' });
    expect(bad.status).toBe(422);
    const ok = await putUiFeatures(admin, { sections: { contract_lifecycle: { enabled: true, expiry_warn_days: 30, renewal_warn_days: 45, critical_days: 14, default_currency: 'LYD', amendment_approval_levels: 2, require_reason: true } }, reason: 'Set lifecycle thresholds' });
    expect(ok.status).toBe(200);
    expect(ok.body.sections.contract_lifecycle).toMatchObject({ expiry_warn_days: 30, amendment_approval_levels: 2 });
    expect(ok.body.sections.pmo).toBeUndefined();
    const back = await putUiFeatures(admin, { sections: { contract_lifecycle: { enabled: true, expiry_warn_days: 30, renewal_warn_days: 45, critical_days: 14, default_currency: 'LYD', amendment_approval_levels: 1, require_reason: true } }, reason: 'Back to seed' });
    expect(back.status).toBe(200);
  });

  it('runs the lifecycle: draft -> award -> active -> amendment -> renewal -> closure, with the guards', async () => {
    const created = await admin.api.call('post', '/contract-lifecycle', {
      contract_ref: REF, title_en: 'Test tower supply contract', project_label: 'TEST-PROJECT',
      contract_value: 1000, currency: 'LYD', start_date: iso(-10), end_date: iso(20),
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect(created.body.state).toBe('draft');
    expect(created.body.renewal_due_date).toBe(iso(20));

    const skip = await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'active', reason: 'Skipping award' });
    expect(skip.status).toBe(422);
    const awarded = await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'awarded', reason: 'Awarded to the bidder' });
    expect(awarded.status).toBe(200);
    expect(awarded.body.state).toBe('awarded');
    expect(awarded.body.award_date).not.toBeNull();
    const active = await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'active', reason: 'Works start' });
    expect(active.status).toBe(200);
    expect(active.body.events.map((e: { event_type: string }) => e.event_type)).toContain('activated');

    const dupe = await admin.api.call('post', '/contract-lifecycle', { contract_ref: REF, title_en: 'Duplicate ref' });
    expect(dupe.status).toBe(422);

    const amend = await admin.api.call('post', `/contract-lifecycle/${id}/amendments`, {
      amendment_type: 'value', title: 'Extra tower scope', value_delta: 250, new_end_date: iso(50), reason: 'Two more towers',
    });
    expect(amend.status).toBe(201);
    expect(amend.body.amendment_no).toBe(1);
    expect(amend.body.status).toBe('draft');
    const approved = await admin.api.call('post', `/contract-lifecycle/${id}/amendments/${amend.body.id}/approve`, {});
    expect(approved.status).toBe(200);
    const applied = await admin.api.call('post', `/contract-lifecycle/${id}/amendments/${amend.body.id}/apply`, {});
    expect(applied.status).toBe(200);
    expect(applied.body.contract_value).toBe(1250);
    expect(applied.body.end_date).toBe(iso(50));
    expect(applied.body.current_amendment_no).toBe(1);
    const again = await admin.api.call('post', `/contract-lifecycle/${id}/amendments/${amend.body.id}/apply`, {});
    expect(again.status).toBe(422);

    const renewal = await admin.api.call('post', `/contract-lifecycle/${id}/renewal/start`, { reason: 'Term ends soon' });
    expect(renewal.status).toBe(200);
    expect(renewal.body.state).toBe('renewal_pending');
    const done = await admin.api.call('post', `/contract-lifecycle/${id}/renewal/complete`, { new_end_date: iso(400), value_delta: 100, reason: 'Renewed for a year' });
    expect(done.status).toBe(200);
    expect(done.body.state).toBe('active');
    expect(done.body.end_date).toBe(iso(400));
    expect(done.body.contract_value).toBe(1350);
    expect(done.body.current_amendment_no).toBe(2);
    expect(done.body.amendments.find((a: { amendment_type: string }) => a.amendment_type === 'renewal')?.status).toBe('applied');

    const closed = await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'closed', reason: 'Works complete', closure_reason: 'Works complete and handed over' });
    expect(closed.status).toBe(200);
    expect(closed.body.state).toBe('closed');
    expect(closed.body.closed_at).not.toBeNull();
    const reopen = await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'active', reason: 'Reopen' });
    expect(reopen.status).toBe(422);
    const edit = await admin.api.call('put', `/contract-lifecycle/${id}`, { title_en: 'Too late' }, { 'If-Match': String(closed.headers.etag) });
    expect(edit.status).toBe(422);
    // A closed contract takes no further edits at all, renewal fields included.
    const renewalEdit = await admin.api.call('put', `/contract-lifecycle/${id}`, { auto_renewal: true, renewal_terms: 'Too late' }, { 'If-Match': String(closed.headers.etag) });
    expect(renewalEdit.status).toBe(422);
  });

  it('warns on expiry: a contract ending inside the warn window shows in /contract-lifecycle/expiry', async () => {
    const created = await admin.api.call('post', '/contract-lifecycle', {
      contract_ref: REF2, title_en: 'Expiring test contract', contract_value: 500, start_date: iso(-300), end_date: iso(10),
    });
    expect(created.status).toBe(201);
    await admin.api.call('post', `/contract-lifecycle/${created.body.id}/transition`, { to_state: 'awarded', reason: 'Awarded' });
    await admin.api.call('post', `/contract-lifecycle/${created.body.id}/transition`, { to_state: 'active', reason: 'Active' });
    const exp = await admin.api.call('get', '/contract-lifecycle/expiry');
    expect(exp.status).toBe(200);
    const row = (exp.body.items as { contract_ref: string; level: string; days_to_expiry: number }[]).find((r) => r.contract_ref === REF2);
    expect(row).toBeDefined();
    expect(row!.level).toBe('critical');
    expect(row!.days_to_expiry).toBeGreaterThanOrEqual(9);
    expect(row!.days_to_expiry).toBeLessThanOrEqual(10);
    const sum = await admin.api.call('get', '/contract-lifecycle/summary');
    expect(sum.status).toBe(200);
    expect(sum.body.total).toBe(2);
    expect(sum.body.by_state.active).toBe(1);
    expect(sum.body.by_state.closed).toBe(1);
    expect(['supportive', 'controlling', 'directive', 'strategic']).toContain(sum.body.pmo_type); // #3865 merged: consumer reads its settings key, never a local copy
  });

  it('answers 422, never 500, for malformed ids, paging and dates', async () => {
    expect((await admin.api.call('get', '/contract-lifecycle/not-a-uuid')).status).toBe(422);
    expect((await admin.api.call('get', '/contract-lifecycle?site_id=abc')).status).toBe(422);
    expect((await admin.api.call('get', '/contract-lifecycle?contractor_record_id=abc')).status).toBe(422);
    expect((await admin.api.call('get', '/contract-lifecycle?limit=abc')).status).toBe(422);
    expect((await admin.api.call('get', '/contract-lifecycle?offset=-1')).status).toBe(422);
    expect((await admin.api.call('get', '/contract-lifecycle/expiry?level=bogus')).status).toBe(422);
    const badRenewal = await admin.api.call('post', '/contract-lifecycle', {
      contract_ref: 'CL-TEST-9636-3', title_en: 'Renewal after end', start_date: iso(-10), end_date: iso(20), renewal_due_date: iso(30),
    });
    expect(badRenewal.status).toBe(422);
    const badDate = await admin.api.call('post', '/contract-lifecycle', {
      contract_ref: 'CL-TEST-9636-3', title_en: 'Impossible date', end_date: '2026-02-31',
    });
    expect(badDate.status).toBe(422);
  });

  it('enforces the enabled setting on every door', async () => {
    const off = await putUiFeatures(admin, { sections: { contract_lifecycle: { ...LIFECYCLE_SEED, enabled: false } }, reason: 'Disable lifecycle' });
    expect(off.status).toBe(200);
    try {
      expect((await admin.api.call('get', '/contract-lifecycle')).status).toBe(403);
      expect((await admin.api.call('get', '/contract-lifecycle/summary')).status).toBe(403);
      expect((await admin.api.call('post', '/contract-lifecycle', { contract_ref: 'CL-TEST-9636-3', title_en: 'While disabled' })).status).toBe(403);
    } finally {
      const on = await putUiFeatures(admin, { sections: { contract_lifecycle: LIFECYCLE_SEED }, reason: 'Enable lifecycle' });
      expect(on.status).toBe(200);
    }
    expect((await admin.api.call('get', '/contract-lifecycle')).status).toBe(200);
  });

  it('keeps writes inside the caller regions and hides the contractor name without the contractors grant', async () => {
    const home = await makeSite(db, 7, { prefix: 'CL' });
    const away = await makeSite(db, 6, { prefix: 'CL' });
    const regional = await actor(app, db, {
      grants: [['contract_lifecycle', 'view'], ['contract_lifecycle', 'create'], ['contract_lifecycle', 'edit']],
      regions: [7], modules: null,
    });
    const escape = await regional.api.call('post', '/contract-lifecycle', { contract_ref: 'CL-TEST-9636-6', title_en: 'Region escape', site_id: away.id });
    expect(escape.status).toBe(403);
    const mine = await regional.api.call('post', '/contract-lifecycle', { contract_ref: 'CL-TEST-9636-6', title_en: 'Home region', site_id: home.id });
    expect(mine.status).toBe(201);
    const move = await regional.api.call('put', `/contract-lifecycle/${mine.body.id}`, { site_id: away.id }, { 'If-Match': String(mine.headers.etag) });
    expect(move.status).toBe(403);

    const rec = await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, state, is_current, levels_required, current_level, submitted_at, approved_at, data)
       VALUES (gen_random_uuid(), 'contractors', $1, 7, 'approved', true, 1, 1, now(), now(), $2::jsonb) RETURNING entity_id`,
      [home.id, JSON.stringify({ contractor_name: 'CL Leak Test Co', team_name: 'Team CL', contract_ref: 'CL-X' })],
    );
    contractorRecordId = rec.rows[0].entity_id as string;
    const linked = await admin.api.call('post', '/contract-lifecycle', {
      contract_ref: 'CL-TEST-9636-7', title_en: 'Linked contractor', contractor_record_id: contractorRecordId,
    });
    expect(linked.status).toBe(201);
    const viewer = await actor(app, db, { grants: [['contract_lifecycle', 'view']], regions: null, modules: null });
    const seen = await viewer.api.call('get', '/contract-lifecycle?search=CL-TEST-9636-7');
    expect(seen.status).toBe(200);
    expect(seen.body.items[0].contractor_name).toBeNull();
    const adminSeen = await admin.api.call('get', '/contract-lifecycle?search=CL-TEST-9636-7');
    expect(adminSeen.body.items[0].contractor_name).toBe('CL Leak Test Co');
  });

  it('refuses an amendment that ends before the renewal date', async () => {
    const created = await admin.api.call('post', '/contract-lifecycle', {
      contract_ref: 'CL-TEST-9636-5', title_en: 'Renewal guard', contract_value: 100,
      start_date: iso(-100), end_date: iso(100), renewal_due_date: iso(50),
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'awarded', reason: 'Awarded' });
    await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'active', reason: 'Active' });
    const amend = await admin.api.call('post', `/contract-lifecycle/${id}/amendments`, {
      amendment_type: 'time', title: 'Shorten past renewal', new_end_date: iso(40), reason: 'Shorter term',
    });
    expect(amend.status).toBe(201);
    await admin.api.call('post', `/contract-lifecycle/${id}/amendments/${amend.body.id}/approve`, {});
    const applied = await admin.api.call('post', `/contract-lifecycle/${id}/amendments/${amend.body.id}/apply`, {});
    expect(applied.status).toBe(422);
  });

  it('completing a renewal needs the approve grant above one approval level and extends the term', async () => {
    const created = await admin.api.call('post', '/contract-lifecycle', {
      contract_ref: 'CL-TEST-9636-4', title_en: 'Renewal approval', contract_value: 100,
      start_date: iso(-300), end_date: iso(10),
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'awarded', reason: 'Awarded' });
    await admin.api.call('post', `/contract-lifecycle/${id}/transition`, { to_state: 'active', reason: 'Active' });
    await admin.api.call('post', `/contract-lifecycle/${id}/renewal/start`, { reason: 'Term ends soon' });
    const backwards = await admin.api.call('post', `/contract-lifecycle/${id}/renewal/complete`, { new_end_date: iso(5), reason: 'Backwards' });
    expect(backwards.status).toBe(422);
    const levels = await putUiFeatures(admin, { sections: { contract_lifecycle: { ...LIFECYCLE_SEED, amendment_approval_levels: 2 } }, reason: 'Two approval levels' });
    expect(levels.status).toBe(200);
    try {
      const editor = await actor(app, db, {
        grants: [['contract_lifecycle', 'view'], ['contract_lifecycle', 'edit']], regions: null, modules: null,
      });
      const refused = await editor.api.call('post', `/contract-lifecycle/${id}/renewal/complete`, { new_end_date: iso(400), reason: 'Renewed' });
      expect(refused.status).toBe(403);
      const done = await admin.api.call('post', `/contract-lifecycle/${id}/renewal/complete`, { new_end_date: iso(400), reason: 'Renewed' });
      expect(done.status).toBe(200);
      expect(done.body.state).toBe('active');
      expect(done.body.end_date).toBe(iso(400));
    } finally {
      const back = await putUiFeatures(admin, { sections: { contract_lifecycle: LIFECYCLE_SEED }, reason: 'Back to one level' });
      expect(back.status).toBe(200);
    }
  });

  it('scopes construction and site ESG / asset reads by grant, region and project membership (9927, 10948)', async () => {
    const home = await makeSite(db, 7, { prefix: 'CLP' });
    const away = await makeSite(db, 6, { prefix: 'CLP' });
    const stamp = Date.now().toString(36).toUpperCase();
    const homeProject = `CLP-HOME-${stamp}`;
    const awayProject = `CLP-AWAY-${stamp}`;
    const hp = await db.query('INSERT INTO projects (code, name_en, region_id) VALUES ($1, $2, 7) RETURNING id', [homeProject, 'CL pack home']);
    const ap = await db.query('INSERT INTO projects (code, name_en, region_id) VALUES ($1, $2, 6) RETURNING id', [awayProject, 'CL pack away']);
    await db.query('UPDATE sites SET project_id = $1 WHERE id = $2', [hp.rows[0].id, home.id]);
    await db.query('UPDATE sites SET project_id = $1 WHERE id = $2', [ap.rows[0].id, away.id]);
    const regional = await actor(app, db, { grants: [['contract_lifecycle', 'view']], regions: [7], modules: null });
    const noGrant = await actor(app, db, { grants: [['sites', 'view']], regions: [7], modules: null });
    await db.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)', [hp.rows[0].id, regional.user.id]);

    const constructionSeed = { enabled: false, eot_notice_days: 28, eot_response_days: 42, claim_notice_days: 28, delay_recovery_trigger_days: 14, hse_ltifr_target: 1, final_account_days: 90, require_handover_checklist: true, notify_admins: true };
    const esgSeed = { enabled: false, diesel_co2e_kg_per_litre: 2.68, grid_co2e_kg_per_kwh: 0.5, esg_target_score: 70, warranty_alert_days: 60, maintenance_alert_days: 30, notify_admins: true };
    // Both packs ship off; the ESG door answers its settings before it is activated.
    const esgOff = await admin.api.call('get', '/site-esg-asset/settings');
    expect(esgOff.status).toBe(200);
    expect(esgOff.body.settings.enabled).toBe(false);
    expect((await admin.api.call('get', '/site-esg-asset')).status).toBe(404);
    try {
      const cOn = await admin.api.call('put', '/construction/settings', { settings: { ...constructionSeed, enabled: true }, reason: 'Enable construction pack for scope test' });
      expect(cOn.status).toBe(200);
      const eOn = await admin.api.call('put', '/site-esg-asset/settings', { settings: { ...esgSeed, enabled: true }, reason: 'Enable site ESG asset pack for scope test' });
      expect(eOn.status).toBe(200);

      const overdue = iso(-5);
      for (const [code, project] of [[`CLP-DR-HOME-${stamp}`, homeProject], [`CLP-DR-AWAY-${stamp}`, awayProject]] as const) {
        const saved = await admin.api.call('post', '/construction/delay_recovery', {
          record: { code, project_ref: project, title_en: `Recovery ${code}`, delay_days: 10, recovered_days: 2, due_date: overdue, status: 'open' },
          reason: 'Seed scoped construction record',
        });
        expect(saved.status).toBe(200);
      }
      for (const [code, site] of [[`CLP-ESG-HOME-${stamp}`, home.code], [`CLP-ESG-AWAY-${stamp}`, away.code]] as const) {
        const saved = await admin.api.call('post', '/site-esg-asset/site_esg_assessment', {
          record: { code, site_ref: site, period: '2026-12', title_en: `ESG ${code}`, grid_kwh: 100, solar_kwh: 100, waste_kg: 10, recycled_kg: 5, permit_status: 'valid' },
          reason: 'Seed scoped ESG assessment',
        });
        expect(saved.status).toBe(200);
      }
      for (const [code, site] of [[`CLP-AST-HOME-${stamp}`, home.code], [`CLP-AST-AWAY-${stamp}`, away.code]] as const) {
        const saved = await admin.api.call('post', '/site-esg-asset/asset_lifecycle', {
          record: { code, asset_ref: code, site_ref: site, title_en: `Asset ${code}`, warranty_end: iso(30), status: 'in_service' },
          reason: 'Seed scoped asset record',
        });
        expect(saved.status).toBe(200);
      }

      // No contract_lifecycle grant: every pack read refuses, and nothing leaks in the body.
      for (const path of ['/construction/settings', '/construction', '/construction/deadlines',
        '/site-esg-asset/settings', '/site-esg-asset', '/site-esg-asset/esg', '/site-esg-asset/assets']) {
        const refused = await noGrant.api.call('get', path);
        expect(refused.status, path).toBe(403);
        expect(JSON.stringify(refused.body)).not.toContain(stamp);
      }

      // Region 7 + home project member: home records only, away records never appear.
      const pack = await regional.api.call('get', '/construction');
      expect(pack.status).toBe(200);
      const codes = (pack.body.delay_recovery as { code: string }[]).map((r) => r.code);
      expect(codes).toContain(`CLP-DR-HOME-${stamp}`);
      expect(codes).not.toContain(`CLP-DR-AWAY-${stamp}`);
      expect(JSON.stringify(pack.body)).not.toContain(awayProject);
      const deadlines = await regional.api.call('get', '/construction/deadlines');
      expect(deadlines.status).toBe(200);
      const adminDeadlines = await admin.api.call('get', '/construction/deadlines');
      expect(adminDeadlines.body.recovery_overdue).toBeGreaterThanOrEqual(deadlines.body.recovery_overdue + 1);

      const esgPack = await regional.api.call('get', '/site-esg-asset');
      expect(esgPack.status).toBe(200);
      expect((esgPack.body.site_esg_assessments as { code: string }[]).map((r) => r.code)).toContain(`CLP-ESG-HOME-${stamp}`);
      expect(JSON.stringify(esgPack.body)).not.toContain(`CLP-ESG-AWAY-${stamp}`);
      expect((esgPack.body.asset_lifecycles as { code: string }[]).map((r) => r.code)).toContain(`CLP-AST-HOME-${stamp}`);
      expect(JSON.stringify(esgPack.body)).not.toContain(`CLP-AST-AWAY-${stamp}`);
      const esgPicture = await regional.api.call('get', '/site-esg-asset/esg?period=2026-12');
      expect(esgPicture.status).toBe(200);
      expect(JSON.stringify(esgPicture.body)).toContain(home.code);
      expect(JSON.stringify(esgPicture.body)).not.toContain(away.code);
      const assetPicture = await regional.api.call('get', '/site-esg-asset/assets');
      expect(assetPicture.status).toBe(200);
      expect(JSON.stringify(assetPicture.body)).toContain(`CLP-AST-HOME-${stamp}`);
      expect(JSON.stringify(assetPicture.body)).not.toContain(`CLP-AST-AWAY-${stamp}`);

      // The writes and the settings saves are audited with their reason.
      const audit = await db.query(
        `SELECT count(*)::int AS n FROM audit_log WHERE action IN
           ('construction_pack_settings_update', 'site_esg_asset_settings_update',
            'construction_pack_delay_recovery_save', 'site_esg_asset_site_esg_assessment_save',
            'site_esg_asset_asset_lifecycle_save') AND (reason LIKE '%scope test%' OR reason LIKE 'Seed scoped%')`);
      expect(audit.rows[0].n).toBeGreaterThanOrEqual(5);
    } finally {
      // Best-effort row cleanup (the wf_backstop trigger may refuse a direct delete); restoring the
      // shipped off settings always runs so no other suite inherits an enabled pack.
      for (const [table, like] of [['construction_delay_recovery', `CLP-DR-%-${stamp}`],
        ['site_esg_assessments', `CLP-ESG-%-${stamp}`], ['asset_lifecycle', `CLP-AST-%-${stamp}`]] as const) {
        try { await db.query(`DELETE FROM ${table} WHERE code LIKE $1`, [like]); } catch { /* left for data reset */ }
      }
      await admin.api.call('put', '/construction/settings', { settings: constructionSeed, reason: 'Disable construction pack after scope test' });
      await admin.api.call('put', '/site-esg-asset/settings', { settings: esgSeed, reason: 'Disable site ESG asset pack after scope test' });
      try {
        await db.query('DELETE FROM project_members WHERE project_id IN ($1, $2)', [hp.rows[0].id, ap.rows[0].id]);
        await db.query('UPDATE sites SET project_id = NULL WHERE id IN ($1, $2)', [home.id, away.id]);
        await db.query('DELETE FROM projects WHERE id IN ($1, $2)', [hp.rows[0].id, ap.rows[0].id]);
      } catch { /* left for data reset */ }
    }
  });
});
