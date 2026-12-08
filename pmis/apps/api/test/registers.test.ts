import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { allLocked, open, q, taskId, taskRow } from './calc-helpers';
import { makeTask } from './wf-helpers';
import { beginAs, ensureRole, makeUser, startApp, superDb } from './helpers';
import { GECOL, HLC, PERMIT_CW, PROC, G, Team, approveAll, createRec, otherSite, patch, post, recPath, regCell, team } from './reg-helpers';
import { actor, groupWith, makeSite, plainAdmin, setCell } from './wf-helpers';
import { partyWithContract } from './p4b-helpers';

/**
 * Migration 0019: the register framework with Procurement, GECOL, HLC and Permits & HSE. Each describe builds its own site and holders in
 * regions 6 and 7 (no other suite writes register cells), so the suites can run in parallel on one database. Dates are fixed past dates:
 * nothing here depends on the weekday.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
// The matrix, warehouse and catalog suites rewrite cells and level counts of register rows too: one test at a time (same lock).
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

const R = 7;

describe('catalogue and read access', () => {
  it('lists the enabled registers a caller may use, with their fields, and refuses a module the caller does not hold', async () => {
    const t = await team(app, db, 'gecol', 'gecol', R);
    const res = await t.entry.api.call('get', '/registers');
    expect(res.status).toBe(200);
    const keys = res.body.items.map((i: { register_key: string }) => i.register_key);
    expect(keys).toEqual(['gecol']);                                   // only the module the caller holds
    expect(res.body.items[0].approval_levels).toBe(2);
    expect(res.body.items[0].fields.map((f: { code: string }) => f.code)).toContain('power_on_date');
    const admin = await plainAdmin(app, db);
    const all = await admin.api.call('get', '/registers');
    expect(all.body.items.map((i: { register_key: string }) => i.register_key).sort()).toEqual(['acceptance_tests', 'acquisition', 'as_built', 'car_dispatcher', 'change_control', 'contract_boq', 'contractors', 'deliverables', 'dismantle', 'financial_advances', 'gecol', 'hlc', 'incidents', 'invoices', 'issues', 'lessons_learned', 'meetings', 'permits_hse', 'procurement', 'quality', 'readiness_handover', 'rf_design', 'risks', 'tenders', 'tools_equipment', 'warehouse', 'warranty_dlp']);
    const permits = all.body.items.find((i: { register_key: string }) => i.register_key === 'permits_hse');
    expect(permits.fields.find((f: { code: string }) => f.code === 'permit_type').options.map((o: { value: string }) => o.value)).toContain('Access - CW');
    expect(permits.fields.find((f: { code: string }) => f.code === 'na_approved_by').read_only).toBe(true);
    // 0.4.6: the form section of each base field, from the field definitions
    expect(permits.fields.find((f: { code: string }) => f.code === 'valid_from').section).toBe('Validity');
    expect(all.body.items.find((i: { register_key: string }) => i.register_key === 'gecol').fields.find((f: { code: string }) => f.code === 'power_on_date').section).toBe('Meter and power-on');

    // permission denied: no grant on the module at all
    const nobody = await actor(app, db, { grants: G('gecol', 'view'), regions: [R], modules: null });
    const denied = await nobody.api.call('get', recPath('procurement'));
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('module_forbidden');
    expect((await nobody.api.call('get', recPath('nope'))).status).toBe(404);
  });
});

describe('create and edit (entry ownership, validation, If-Match)', () => {
  it('creates a draft for an entry holder only, checks the grid right, the region and the data', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const res = await t.entry.api.call('post', recPath('procurement'), { site_id: t.site.id, record_type: 'pr', data: PROC });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ state: 'entry', current_level: 1, version: 1, version_no: 1, is_current: false, site_code: t.site.code, record_type: 'pr' });
    expect(res.headers.etag).toBe('"1"');
    expect(res.body.allowed_actions).toEqual(expect.arrayContaining(['edit', 'submit']));
    expect(res.body.ball_in_court.level_kind).toBe('entry');
    // audit: the creation carries its after values
    const au = await q<{ after: { data: { pr_no: string } } }>(db, `SELECT after FROM audit_log WHERE entity_type = 'register_record' AND entity_id = $1 AND action = 'register_record_create'`, [res.body.id]);
    expect(au[0]!.after.data.pr_no).toBe('PR-1001');
    // the approved typed table is untouched by a draft
    expect((await q(db, 'SELECT 1 FROM procurement_records WHERE site_id = $1', [t.site.id])).length).toBe(0);

    // permission denied: a holder of the review cell is not an entry holder (Q56 ownership)
    const reviewerRights = await actor(app, db, { grants: G('procurement', 'view', 'create', 'edit'), regions: [R], modules: null });
    const notOwner = await reviewerRights.api.call('post', recPath('procurement'), { site_id: t.site.id, data: PROC });
    expect(notOwner.status).toBe(403);
    expect(notOwner.body.code).toBe('not_eligible_holder');
    // permission denied: an entry holder of the matrix without the create right in the grid
    const viewOnly = await actor(app, db, { grants: G('procurement', 'view'), regions: [R], modules: null });
    await regCell(db, 'procurement', R, 'entry', { user: [t.entry.user.id, viewOnly.user.id] });
    const noGrant = await viewOnly.api.call('post', recPath('procurement'), { site_id: t.site.id, data: PROC });
    expect(noGrant.status).toBe(403);
    expect(noGrant.body.code).toBe('action_forbidden');
    await regCell(db, 'procurement', R, 'entry', { user: [t.entry.user.id] });
    // a site outside the caller's regions does not exist for the caller
    const other = await makeSite(db, 6, { prefix: 'REG' });
    expect((await t.entry.api.call('post', recPath('procurement'), { site_id: other.id, data: PROC })).status).toBe(404);
    expect((await t.entry.api.call('post', recPath('procurement'), { data: PROC })).status).toBe(422);   // a site is required
  });

  it('refuses another team\'s purchase request, unknown fields, bad dates and values outside a list (field-level errors)', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const codes = async (data: Record<string, unknown>): Promise<string[]> => {
      const r = await t.entry.api.call('post', recPath('procurement'), { site_id: t.site.id, data });
      expect(r.status).toBe(422);
      return r.body.errors.map((e: { code: string }) => e.code);
    };
    expect(await codes({ ...PROC, scope: 'GECOL' })).toEqual(['wrong_register']);      // Q56: the GECOL team enters it in the GECOL register
    // 0042: scope HLC is a Procurement scope now, but it belongs to the HLC Fiber Team's row of the Matrix (hlc-procurement.test.ts)
    const hlc = await t.entry.api.call('post', recPath('procurement'), { site_id: t.site.id, data: { ...PROC, scope: 'HLC' } });
    expect(hlc.status).toBe(403);
    expect(hlc.body.code).toBe('not_eligible_holder');
    expect(await codes({ colour: 'red' })).toEqual(['unknown_field']);
    expect(await codes({ pr_date: '2026-13-40' })).toEqual(['invalid_date']);
    expect(await codes({ pr_date: '2019-12-31' })).toEqual(['invalid_date']);
    expect(await codes({ pr_date: '2035-12-30' })).toEqual(['future_date']);             // an actual date cannot be in the future
    expect(await codes({ delivery: 'Magic' })).toEqual(['not_in_list']);
    const custom = await t.entry.api.call('post', recPath('procurement'), { site_id: t.site.id, data: PROC, custom: { not_defined: 1 } });
    expect(custom.status).toBe(422);
    expect(custom.body.errors[0].path).toBe('/custom/not_defined');
  });

  it('edits a draft with If-Match, clears a value with null, and refuses a non-holder and an edit outside entry', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const rec = await createRec(t, PROC);
    expect((await t.entry.api.call('patch', recPath('procurement', rec.id), { data: { remark: 'x' } })).status).toBe(428);
    const ok = await patch(t.entry.api, 'procurement', rec.id, 1, { data: { remark: 'first', pr_no: null } });
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(2);
    expect(ok.body.data.remark).toBe('first');
    expect(ok.body.data.pr_no).toBeUndefined();
    expect((await patch(t.entry.api, 'procurement', rec.id, 1, { data: { remark: 'stale' } })).status).toBe(412);
    expect((await patch(t.entry.api, 'procurement', rec.id, 2, {})).status).toBe(422);
    const rights = await actor(app, db, { grants: G('procurement', 'view', 'create', 'edit'), regions: [R], modules: null });
    const denied = await patch(rights.api, 'procurement', rec.id, 2, { data: { remark: 'no' } });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('not_eligible_holder');
    expect((await patch(t.review.api, 'procurement', rec.id, 2, { data: { remark: 'no' } })).body.code).toBe('action_forbidden');   // no edit right in the grid
    const noEdit = await actor(app, db, { grants: G('procurement', 'view'), regions: [R], modules: null });
    await regCell(db, 'procurement', R, 'entry', { user: [t.entry.user.id, noEdit.user.id] });
    const forbidden = await patch(noEdit.api, 'procurement', rec.id, 2, { data: { remark: 'no' } });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe('action_forbidden');
    await regCell(db, 'procurement', R, 'entry', { user: [t.entry.user.id] });
    const au = await q<{ before: { data: { remark?: string } }; after: { data: { remark?: string } } }>(
      db, `SELECT before, after FROM audit_log WHERE entity_type = 'register_record' AND entity_id = $1 AND action = 'register_record_update'`, [rec.id]);
    expect(au[0]!.before.data.remark).toBeUndefined();
    expect(au[0]!.after.data.remark).toBe('first');
    // after the submission the record is no longer editable
    const sub = await post(t.entry.api, 'procurement', rec.id, 'submit', 2);
    expect(sub.status).toBe(200);
    const edit = await patch(t.entry.api, 'procurement', rec.id, sub.body.version, { data: { remark: 'late' } });
    expect(edit.status).toBe(409);
    expect(edit.body.code).toBe('invalid_transition');
  });
});

describe('submit validation (the register rules are blocking)', () => {
  it('lists every problem with its field, for each register', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const submitErrors = async (data: Record<string, unknown>): Promise<string[]> => {
      const rec = await createRec(t, data);
      const r = await post(t.entry.api, 'procurement', rec.id, 'submit', rec.version);
      expect(r.status).toBe(422);
      expect(r.body.code).toBe('validation_failed');
      return r.body.errors.map((e: { code: string }) => e.code).sort();
    };
    expect(await submitErrors({ remark: 'empty' })).toEqual(['required', 'required']);                       // scope and order status
    expect(await submitErrors({ ...PROC, delivery: 'In-House' })).toEqual(['in_house_with_pr']);
    expect(await submitErrors({ ...PROC, po_wo_no: 'PO-1', po_wo_date: '2026-01-02' })).toEqual(['po_before_pr']);
    expect(await submitErrors({ scope: 'TE Installation', order_status: 'Open', pr_no: 'x' })).toEqual(['no_pr_po']);
    expect(await submitErrors({ scope: 'CW', order_status: 'Open', delivery: 'Outsourced', po_wo_no: 'PO-9' })).toEqual(['po_without_pr']);

    const g = await team(app, db, 'gecol', 'gecol', R);
    const rg = await createRec(g, { remark: 'only a remark' });
    const eg = await post(g.entry.api, 'gecol', rg.id, 'submit', rg.version);
    expect(eg.body.errors.map((e: { path: string }) => e.path).sort()).toEqual(['/data/pr_no', '/data/request_date']);
    const g2 = await otherSite(db, g);
    const rg2 = await createRec(g2, { ...GECOL, installation_finish: '2026-01-01' });
    const eg2 = await post(g.entry.api, 'gecol', rg2.id, 'submit', rg2.version);
    expect(eg2.body.errors.map((e: { code: string }) => e.code)).toEqual(['negative_duration']);               // finish before the request (DQ10)
    const h = await team(app, db, 'hlc', 'hlc', R);
    const rh = await createRec(h, { ...HLC, installation_date: '2026-02-10', tx_link_tested_date: '2026-02-01' });
    const eh = await post(h.entry.api, 'hlc', rh.id, 'submit', rh.version);
    // 0063 (Q148): an execution date also needs the approved HLC purchase request of the site
    expect(eh.body.errors.map((e: { code: string }) => e.code)).toEqual(['before_installation', 'no_approved_hlc_pr']);
  });

  it('refuses a GECOL or HLC record for a site whose scope says N/A (DQ07)', async () => {
    const g = await team(app, db, 'gecol', 'gecol', R);
    await db.query(`UPDATE sites SET scope_gecol_power = 'na' WHERE id = $1`, [g.site.id]);
    const r = await g.entry.api.call('post', recPath('gecol'), { site_id: g.site.id, data: GECOL });
    expect(r.status).toBe(422);
    expect(r.body.errors[0].code).toBe('scope_conflict');
  });
});

describe('approval flow: two levels, projection, rejection, history', () => {
  it('goes L1 Data Entry -> L2 Data Reviewer & Approver, projects the approved values and audits every step with before and after', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const rec = await createRec(t, { ...PROC, team_id: null });
    let res = await post(t.entry.api, 'procurement', rec.id, 'submit', rec.version);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: 'in_approval', current_level: 2, levels_required: 2 });
    expect(res.body.ball_in_court.level_kind).toBe('approve');
    expect(res.body.ball_in_court.level_code).toBe('L2');
    expect(res.body.ball_in_court.holders.map((h: { ref_id: string }) => h.ref_id)).toEqual([t.approve.user.id]);
    expect(res.body.last_transition.skipped_levels).toEqual([]);
    expect((await q(db, 'SELECT 1 FROM procurement_records WHERE site_id = $1', [t.site.id])).length).toBe(0);   // not approved: nothing projected

    // the wrong person, the wrong action and the wrong state
    const wrong = await post(t.entry.api, 'procurement', rec.id, 'approve', res.body.version);
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe('action_forbidden');   // no approve right
    expect((await post(t.approve.api, 'procurement', rec.id, 'review', res.body.version)).status).toBe(409);   // there is no middle level
    // permission denied: the former reviewer is not an L2 holder
    expect((await post(t.review.api, 'procurement', rec.id, 'approve', res.body.version)).status).toBe(403);
    // the final approval needs step-up
    const noStep = await actor(app, db, { level: 'approve', grants: G('procurement', 'view', 'approve'), regions: [R], modules: null, stepUp: false });
    await regCell(db, 'procurement', R, 'approve', { user: [noStep.user.id] });
    const needStep = await post(noStep.api, 'procurement', rec.id, 'approve', res.body.version);
    expect(needStep.status).toBe(401);
    expect(needStep.body.code).toBe('step_up_required');
    await regCell(db, 'procurement', R, 'approve', { user: [t.approve.user.id] });
    await t.approve.api.stepUp(t.approve.user.password);
    expect((await post(t.approve.api, 'procurement', rec.id, 'approve', res.body.version - 1)).status).toBe(412);
    res = await post(t.approve.api, 'procurement', rec.id, 'approve', res.body.version, { via: 'drag' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: 'approved', is_current: true, self_approval: false });
    expect(res.body.approved_by.id).toBe(t.approve.user.id);
    expect(res.body.allowed_actions).not.toContain('approve');

    const typed = await q<Record<string, unknown>>(db, `SELECT scope, delivery, pr_no, pr_date::text AS pr_date, order_status, record_version, register_record_id::text AS rid, id::text AS id FROM procurement_records WHERE site_id = $1`, [t.site.id]);
    expect(typed).toHaveLength(1);
    expect(typed[0]).toMatchObject({ scope: 'CW', delivery: 'Outsourced', pr_no: 'PR-1001', pr_date: '2026-01-05', order_status: 'Open', record_version: 1, rid: rec.id, id: rec.entity_id });

    const hist = await t.review.api.call('get', recPath('procurement', rec.id, '/history'));
    expect(hist.body.items.map((s: { action: string }) => s.action)).toEqual(['create', 'submit', 'approve']);
    expect(hist.body.items[2]).toMatchObject({ stepup_verified: true, after_state: 'approved' });
    const audit = await q<{ action: string; before: { state: string }; after: { state: string; via?: string } }>(
      db, `SELECT action, before, after FROM audit_log WHERE entity_type = 'register_record' AND entity_id = $1 ORDER BY id`, [rec.id]);
    expect(audit.map((a) => a.action)).toEqual(['register_record_create', 'register_record_submit', 'register_record_approve']);
    expect(audit[2]!.before.state).toBe('in_approval');
    expect(audit[2]!.after.state).toBe('approved');
    expect(audit[2]!.after.via).toBe('drag');
    // the History of a record outside the caller's regions does not exist
    const outsider = await actor(app, db, { grants: G('procurement', 'view'), regions: [6], modules: null });
    expect((await outsider.api.call('get', recPath('procurement', rec.id, '/history'))).status).toBe(404);
  });

  it('rejects back to L1 with a mandatory note, and the record comes back to the person who must fix it', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const rec = await createRec(t, PROC);
    let res = await post(t.entry.api, 'procurement', rec.id, 'submit', rec.version);
    const noNote = await post(t.approve.api, 'procurement', rec.id, 'reject', res.body.version, {});
    expect(noNote.status).toBe(422);
    expect(noNote.body.code).toBe('note_required');
    const notHolder = await post(t.entry.api, 'procurement', rec.id, 'reject', res.body.version, { note: 'x' });
    expect(notHolder.status).toBe(403);
    res = await post(t.approve.api, 'procurement', rec.id, 'reject', res.body.version, { note: 'PO number is missing' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: 'entry', current_level: 1, return_count: 1, last_return_note: 'PO number is missing' });
    expect(res.body.last_transition.returned_to_level).toBe(1);
    const fixed = await patch(t.entry.api, 'procurement', rec.id, res.body.version, { data: { remark: 'fixed' } });
    expect(fixed.status).toBe(200);
    res = await post(t.entry.api, 'procurement', rec.id, 'submit', fixed.body.version);
    expect(res.body.state).toBe('in_approval');
    const hist = await t.entry.api.call('get', recPath('procurement', rec.id, '/history'));
    expect(hist.body.items.map((s: { action: string }) => s.action)).toEqual(['create', 'submit', 'reject', 'edit', 'submit']);
    expect(hist.body.items[2].note).toBe('PO number is missing');
  });
});

describe('the two levels: one person holding both (B5), and records already submitted on an older snapshot (B7)', () => {
  /** A record submitted before migration 0032 carries a snapshot of 1 to 3 levels; the same marks are what the engine reads. */
  const snapshot = (id: string, levels: number) => db.query('UPDATE register_records SET levels_required = $2, path_frozen_at = now() WHERE id = $1', [id, levels]);

  it('a person who holds L1 and L2 approves with the submission: step-up, flagged as self-approval, the skip is logged', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const both = await actor(app, db, { level: 'approve', grants: G('procurement', 'view', 'create', 'edit', 'approve'), regions: [R], modules: null, stepUp: false });
    await regCell(db, 'procurement', R, 'entry', { user: [both.user.id] });
    await regCell(db, 'procurement', R, 'approve', { user: [both.user.id] });   // granted together: L1 and L2
    const rec = await createRec({ ...t, entry: both }, PROC);
    const noStep = await post(both.api, 'procurement', rec.id, 'submit', rec.version);
    expect(noStep.status).toBe(401);
    expect(noStep.body.code).toBe('step_up_required');
    await both.api.stepUp(both.user.password);
    const res = await post(both.api, 'procurement', rec.id, 'submit', rec.version);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: 'approved', self_approval: true, levels_required: 2 });
    expect(res.body.last_transition.skipped_levels).toEqual([2]);
    const hist = await both.api.call('get', recPath('procurement', rec.id, '/history'));
    expect(hist.body.items.find((s: { action: string }) => s.action === 'submit')).toMatchObject({ self_approval: true, stepup_verified: true });
    expect(hist.body.items.filter((s: { action: string }) => s.action === 'auto_skip')).toHaveLength(1);
    const audit = await q(db, `SELECT 1 FROM audit_log WHERE entity_type = 'register_record' AND entity_id = $1 AND action = 'register_record_auto_skip'`, [rec.id]);
    expect(audit).toHaveLength(1);
  });

  it('a record submitted on 3 levels finishes on them (the middle holder reviews), and a rejection after a skip returns to the person who acted', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    await regCell(db, 'procurement', R, 'review', { user: [t.entry.user.id] });   // the entry holder also holds the middle level
    const rec = await createRec(t, PROC);
    await snapshot(rec.id, 3);
    let res = await post(t.entry.api, 'procurement', rec.id, 'submit', rec.version);
    expect(res.body).toMatchObject({ state: 'in_approval', current_level: 3, levels_required: 3 });
    expect(res.body.last_transition.skipped_levels).toEqual([2]);
    expect(res.body.self_approval).toBe(false);
    res = await post(t.approve.api, 'procurement', rec.id, 'reject', res.body.version, { note: 'check the PR date' });
    expect(res.body).toMatchObject({ state: 'entry', current_level: 1 });                                   // not to the skipped level
    expect(res.body.ball_in_court.claimed_by.id).toBe(t.entry.user.id);
    res = await post(t.entry.api, 'procurement', rec.id, 'submit', res.body.version);
    expect(res.body.last_transition.skipped_levels).toEqual([2]);                                           // applied again on resubmission
    const hist = await t.entry.api.call('get', recPath('procurement', rec.id, '/history'));
    expect(hist.body.items.filter((s: { action: string }) => s.action === 'auto_skip')).toHaveLength(2);
  });

  it('a record submitted on a 3-level snapshot runs entry, review, approve; a new record has 2 levels', async () => {
    const t = await team(app, db, 'hlc', 'hlc', R);
    const rec = await createRec(t, HLC);
    await snapshot(rec.id, 3);
    let res = await post(t.entry.api, 'hlc', rec.id, 'submit', rec.version);
    expect(res.body).toMatchObject({ state: 'in_review', levels_required: 3 });
    res = await post(t.review.api, 'hlc', rec.id, 'review', res.body.version);
    expect(res.body).toMatchObject({ state: 'in_approval', levels_required: 3 });
    const fresh = await createRec(await otherSite(db, t), { ...HLC, remark: 'HR-2' });
    expect((await t.entry.api.call('get', recPath('hlc', fresh.id))).body.levels_required).toBe(2);
  });

  it('a single-level snapshot is still a self-approval that needs step-up', async () => {
    const t = await team(app, db, 'permits_hse', 'permits_hse', R);
    const solo = await actor(app, db, { level: 'approve', grants: G('permits_hse', 'view', 'create', 'edit', 'approve'), regions: [R], modules: null, stepUp: false });
    await regCell(db, 'permits_hse', R, 'entry', { user: [solo.user.id] });
    await regCell(db, 'permits_hse_te', R, 'entry', { user: [solo.user.id] });   // 0050: an Access - TE permit is entered on the TE stream row
    const rec2 = await createRec({ ...t, entry: solo }, { ...PERMIT_CW, permit_type: 'Access - TE' });
    await snapshot(rec2.id, 1);
    const noStep = await post(solo.api, 'permits_hse', rec2.id, 'submit', rec2.version);
    expect(noStep.status).toBe(401);
    expect(noStep.body.code).toBe('step_up_required');
    await solo.api.stepUp(solo.user.password);
    const done = await post(solo.api, 'permits_hse', rec2.id, 'submit', rec2.version);
    expect(done.body).toMatchObject({ state: 'approved', self_approval: true, levels_required: 1 });
  });

  it('refuses to set a level count of 1 or 3 on a register row, a stage or a task (the count is fixed at 2)', async () => {
    for (const n of [1, 3]) {
      await expect(db.query(`UPDATE register_definitions SET approval_levels = ${n} WHERE register_key = 'hlc'`)).rejects.toThrow(/two_levels/);
      await expect(db.query(`UPDATE stage_definitions SET approval_levels = ${n} WHERE code = 'MS1'`)).rejects.toThrow(/two_levels/);
      await expect(db.query(`UPDATE task_definitions SET approval_levels = ${n} WHERE code = 'A1'`)).rejects.toThrow(/two_levels/);
    }
  });
});

describe('group levels: claim, release, all members, no holder (B10)', () => {
  it('pins a record to the first member of a group, lets them release it and another claim it', async () => {
    const t = await team(app, db, 'gecol', 'gecol', R);
    const m1 = await actor(app, db, { level: 'entry', grants: G('gecol', 'view', 'create', 'edit'), regions: [R], modules: null });
    const m2 = await actor(app, db, { level: 'entry', grants: G('gecol', 'view', 'create', 'edit'), regions: [R], modules: null });
    const g = await groupWith(db, [m1.user.id, m2.user.id]);
    await regCell(db, 'gecol', R, 'entry', { group: [g] });
    const rec = await createRec({ ...t, entry: m1 }, GECOL);
    expect(rec.ball_in_court.claimed_by.id).toBe(m1.user.id);                       // the first action claims
    const blocked = await patch(m2.api, 'gecol', rec.id, rec.version, { data: { remark: 'mine' } });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('already_claimed');
    expect(blocked.body.claimed_by.id).toBe(m1.user.id);
    expect((await post(m2.api, 'gecol', rec.id, 'release', rec.version)).status).toBe(403);   // only the claimant releases
    const rel = await post(m1.api, 'gecol', rec.id, 'release', rec.version);
    expect(rel.status).toBe(200);
    expect(rel.body.ball_in_court.claimed_by).toBeUndefined();
    const claim = await post(m2.api, 'gecol', rec.id, 'claim', rel.body.version);
    expect(claim.status).toBe(200);
    expect(claim.body.ball_in_court.claimed_by.id).toBe(m2.user.id);
    expect((await post(m1.api, 'gecol', rec.id, 'claim', claim.body.version)).body.code).toBe('already_claimed');
    expect((await post(m2.api, 'gecol', rec.id, 'claim', claim.body.version)).status).toBe(409);   // already holds it
    const outsider = await actor(app, db, { level: 'entry', grants: G('gecol', 'view', 'edit'), regions: [R], modules: null });
    expect((await post(outsider.api, 'gecol', rec.id, 'claim', claim.body.version)).body.code).toBe('not_eligible_holder');
  });

  it('needs every member of an all-members L2, and sends the System Admins the records nobody can act on', async () => {
    const t = await team(app, db, 'hlc', 'hlc', R);
    const a = await actor(app, db, { level: 'approve', grants: G('hlc', 'view', 'approve'), regions: [R], modules: null });
    const b = await actor(app, db, { level: 'approve', grants: G('hlc', 'view', 'approve'), regions: [R], modules: null });
    await regCell(db, 'hlc', R, 'approve', { group: [await groupWith(db, [a.user.id, b.user.id])] }, 'all_members');
    const rec = await createRec(t, HLC);
    let res = await post(t.entry.api, 'hlc', rec.id, 'submit', rec.version);
    expect(res.body.ball_in_court).toMatchObject({ rule: 'all_members', votes_needed: 2, votes_done: 0 });
    await a.api.stepUp(a.user.password);
    await b.api.stepUp(b.user.password);
    res = await post(a.api, 'hlc', rec.id, 'approve', res.body.version);
    expect(res.body.state).toBe('in_approval');
    expect(res.body.last_transition.votes_missing).toBe(1);
    expect((await post(a.api, 'hlc', rec.id, 'approve', res.body.version)).status).toBe(409);   // already voted
    res = await post(b.api, 'hlc', rec.id, 'approve', res.body.version);
    expect(res.body.state).toBe('approved');

    // B10: a level with nobody goes to the System Admins and is never skipped
    const rec2 = await createRec(await otherSite(db, t), { ...HLC, remark: 'HR-3' });
    await regCell(db, 'hlc', R, 'approve', {});
    const sub = await post(t.entry.api, 'hlc', rec2.id, 'submit', rec2.version);
    expect(sub.body.state).toBe('in_approval');
    expect(sub.body.ball_in_court.no_eligible_holder).toBe(true);
    expect((await post(t.approve.api, 'hlc', rec2.id, 'approve', sub.body.version)).status).toBe(403);
    const n = await q(db, `SELECT 1 FROM notifications WHERE kind = 'no_eligible_holder' AND link = $1`, [`/registers/hlc/records/${rec2.id}`]);
    expect(n.length).toBeGreaterThan(0);
    const admin = await plainAdmin(app, db);
    const done = await post(admin.api, 'hlc', rec2.id, 'approve', sub.body.version);
    expect(done.status).toBe(200);
    expect(done.body.state).toBe('approved');
  });
});

describe('Q43: a record that is the source of a task is approved with the task\'s stage row', () => {
  /** Region R: register row holders R1/A1 (review, approve of the register) and stage holders for the task cells. */
  async function withTasks(t: Team, codes: string[], opened: string[]): Promise<{ stageReview: Awaited<ReturnType<typeof actor>>; stageApprove: Awaited<ReturnType<typeof actor>> }> {
    await allLocked(db, t.site);
    // Site Release dated, so gate G2 is open and its stage's tasks may unlock (Q81: a closed gate keeps them locked)
    await db.query(`UPDATE task_instances SET state = 'approved', actual_date = DATE '2025-12-01' WHERE id = $1`, [await taskId(db, t.site, 'MS1')]);
    for (const c of opened) await open(db, await taskId(db, t.site, c));
    const stageReview = await actor(app, db, { level: 'review', grants: G(t.key, 'view'), regions: [t.region], modules: null });
    const stageApprove = await actor(app, db, { level: 'approve', grants: G(t.key, 'view', 'approve'), regions: [t.region], modules: null });
    for (const c of codes) {
      await setCell(db, c, t.region, 'review', { user: [stageReview.user.id] });
      await setCell(db, c, t.region, 'approve', { user: [stageApprove.user.id] });
    }
    return { stageReview, stageApprove };
  }

  it('closes B1 and B2 with the first CW order (stage row), fills the dates, unlocks the successors; the next order uses the register row', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const { stageApprove } = await withTasks(t, ['B1', 'B2'], ['B1']);
    const rec = await createRec(t, PROC);
    let res = await post(t.entry.api, 'procurement', rec.id, 'submit', rec.version);
    expect(res.status).toBe(200);
    expect(res.body.task.task_code).toBe('B1');
    expect(res.body.state).toBe('in_approval');
    // the register row's approver does not hold the stage row's L2 cell
    await t.approve.api.stepUp(t.approve.user.password);
    const wrong = await post(t.approve.api, 'procurement', rec.id, 'approve', res.body.version);
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe('not_eligible_holder');
    expect(res.body.ball_in_court.holders.map((h: { ref_id: string }) => h.ref_id)).toEqual([stageApprove.user.id]);
    expect(res.body.state).toBe('in_approval');
    await stageApprove.api.stepUp(stageApprove.user.password);
    res = await post(stageApprove.api, 'procurement', rec.id, 'approve', res.body.version);
    expect(res.body.state).toBe('approved');
    expect(res.body.last_transition.unlocked_task_ids.length).toBeGreaterThan(0);

    const b1 = await taskRow(db, t.site, 'B1');
    expect(b1).toMatchObject({ state: 'approved', actual_date: '2026-01-05' });
    expect((await taskRow(db, t.site, 'B2')).state).toBe('open');                         // the successor unlocked
    const step = await q<{ note: string; acted_by: string }>(db, `SELECT note, acted_by::text AS acted_by FROM workflow_steps WHERE task_id = $1 AND action = 'approve'`, [await taskId(db, t.site, 'B1')]);
    expect(step[0]!.note).toContain(rec.id);
    expect(step[0]!.acted_by).toBe(stageApprove.user.id);
    const taskAudit = await q(db, `SELECT 1 FROM audit_log WHERE entity_type = 'task' AND entity_id = $1 AND action = 'task_approve'`, [await taskId(db, t.site, 'B1')]);
    expect(taskAudit).toHaveLength(1);

    // a new version with the PO / WO date is the source of B2
    const v2 = await post(t.entry.api, 'procurement', rec.id, 'versions', res.body.version);
    expect(v2.status).toBe(201);
    // 0061 (Q147): an outsourced CW order with its PO / WO names its contractor, which holds an active contract for the scope
    const v2b = await patch(t.entry.api, 'procurement', v2.body.id, v2.body.version, { external_party_id: await partyWithContract(db, { scopes: ['CW'] }), data: { po_wo_no: 'PO-77', po_wo_date: '2026-01-20' } });
    res = await post(t.entry.api, 'procurement', v2.body.id, 'submit', v2b.body.version);
    expect(res.body.task.task_code).toBe('B2');
    res = await post(stageApprove.api, 'procurement', v2.body.id, 'approve', res.body.version);
    expect(res.body.state).toBe('approved');
    expect(await taskRow(db, t.site, 'B2')).toMatchObject({ state: 'approved', actual_date: '2026-01-20' });
    expect(res.body.is_current).toBe(true);
    const typed = await q<{ po_wo_no: string; record_version: number }>(db, 'SELECT po_wo_no, record_version FROM procurement_records WHERE id = $1', [rec.entity_id]);
    expect(typed[0]).toMatchObject({ po_wo_no: 'PO-77', record_version: 2 });

    // a second CW order finds B1 and B2 closed: not a source, approved by the register row's holders
    const second = await createRec(t, { ...PROC, pr_no: 'PR-2002', pr_date: '2026-02-02' });
    res = await post(t.entry.api, 'procurement', second.id, 'submit', second.version);
    expect(res.body.task).toBeUndefined();
    expect(res.body.ball_in_court.holders.map((h: { ref_id: string }) => h.ref_id)).toEqual([t.approve.user.id]);
    res = await post(t.approve.api, 'procurement', second.id, 'approve', res.body.version);
    expect(res.body.state).toBe('approved');
    expect((await taskRow(db, t.site, 'B1')).actual_date).toBe('2026-01-05');             // the task keeps its first date
  });

  const unlinked = (id: string): Promise<{ id: string }[]> =>
    q<{ id: string }>(db, `SELECT id::text AS id FROM audit_log WHERE entity_type = 'register_record' AND entity_id = $1 AND action = 'register_record_task_unlinked'`, [id]);
  const linkOf = async (id: string): Promise<string | null> => (await q<{ t: string | null }>(db, 'SELECT task_id::text AS t FROM register_records WHERE id = $1', [id]))[0]!.t;

  it('drops the task link when an edit after a rejection no longer matches the task source: the record is approved on the register row, the task stays open', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const { stageApprove } = await withTasks(t, ['B1'], ['B1']);
    const rec = await createRec(t, PROC);
    let res = await post(t.entry.api, 'procurement', rec.id, 'submit', rec.version);
    expect(res.body.task.task_code).toBe('B1');
    expect(await linkOf(rec.id)).not.toBeNull();
    res = await post(stageApprove.api, 'procurement', rec.id, 'reject', res.body.version, { note: 'wrong scope' });
    expect(res.body.state).toBe('entry');
    // the scope no longer says CW / Tower Erection / Site Adaption: STA is not a source of B1
    const fixed = await patch(t.entry.api, 'procurement', rec.id, res.body.version, { data: { scope: 'STA' } });
    expect(fixed.status).toBe(200);
    res = await post(t.entry.api, 'procurement', rec.id, 'submit', fixed.body.version);
    expect(res.status).toBe(200);
    expect(res.body.task).toBeUndefined();
    expect(await linkOf(rec.id)).toBeNull();
    expect(await unlinked(rec.id)).toHaveLength(1);
    // the register row's holders decide now, not the stage row's
    await stageApprove.api.stepUp(stageApprove.user.password);
    expect((await post(stageApprove.api, 'procurement', rec.id, 'approve', res.body.version)).status).toBe(403);
    await t.approve.api.stepUp(t.approve.user.password);
    res = await post(t.approve.api, 'procurement', rec.id, 'approve', res.body.version);
    expect(res.body.state).toBe('approved');
    expect(res.body.last_transition.unlocked_task_ids).toEqual([]);
    expect(await taskRow(db, t.site, 'B1')).toMatchObject({ state: 'open', actual_date: null });
    expect((await q<{ scope: string }>(db, 'SELECT scope FROM procurement_records WHERE id = $1', [rec.entity_id]))[0]!.scope).toBe('STA');
  });

  it('re-checks the match just before the task is closed: data that changed, or a source date that is gone, leaves the task open and the record approved', async () => {
    for (const change of [`data = data || '{"scope": "STA"}'::jsonb`, `data = data - 'pr_date'`]) {
      const t = await team(app, db, 'procurement', 'procurement', R);
      const { stageApprove } = await withTasks(t, ['B1'], ['B1']);
      const rec = await createRec(t, PROC);
      let res = await post(t.entry.api, 'procurement', rec.id, 'submit', rec.version);
      expect(res.body.task.task_code).toBe('B1');
      expect(res.body.state).toBe('in_approval');
      // the data changes behind the workflow (a direct correction by the database administrator)
      await db.query(`UPDATE register_records SET ${change} WHERE id = $1`, [rec.id]);
      await stageApprove.api.stepUp(stageApprove.user.password);
      res = await post(stageApprove.api, 'procurement', rec.id, 'approve', res.body.version);
      expect(res.status, change).toBe(200);
      expect(res.body.state).toBe('approved');
      expect(res.body.last_transition.unlocked_task_ids).toEqual([]);
      expect(await taskRow(db, t.site, 'B1')).toMatchObject({ state: 'open', actual_date: null });
      expect(await linkOf(rec.id)).toBeNull();
      expect(await unlinked(rec.id)).toHaveLength(1);
      expect(await q(db, `SELECT 1 FROM audit_log WHERE entity_type = 'task' AND entity_id = $1 AND action = 'task_approve'`, [await taskId(db, t.site, 'B1')])).toHaveLength(0);
    }
  });

  it('refuses a future source date: at submit when a task is linked, and again when the task is closed (422 future_date)', async () => {
    const t = await team(app, db, 'permits_hse', 'permits_hse', R);
    const { stageApprove } = await withTasks(t, ['B3'], ['B3']);
    // Valid From is not an actual date field of the register, but it is the date of task B3 now
    const rec = await createRec(t, { ...PERMIT_CW, valid_from: '2035-06-01', valid_to: '2035-12-31' });
    const early = await post(t.entry.api, 'permits_hse', rec.id, 'submit', rec.version);
    expect(early.status).toBe(422);
    expect(early.body.errors[0]).toMatchObject({ path: '/data/valid_from', code: 'future_date' });
    expect(await linkOf(rec.id)).toBeNull();
    expect((await taskRow(db, t.site, 'B3')).state).toBe('open');

    // a past date goes through; the date moves into the future behind the workflow: the approval is refused and nothing changes
    const ok = await patch(t.entry.api, 'permits_hse', rec.id, early.body.version ?? rec.version, { data: { valid_from: '2025-12-01' } });
    expect(ok.status).toBe(200);
    const res = await post(t.entry.api, 'permits_hse', rec.id, 'submit', ok.body.version);
    expect(res.body.task.task_code).toBe('B3');
    await db.query(`UPDATE register_records SET data = data || '{"valid_from": "2035-06-01"}'::jsonb WHERE id = $1`, [rec.id]);
    await stageApprove.api.stepUp(stageApprove.user.password);
    const late = await post(stageApprove.api, 'permits_hse', rec.id, 'approve', res.body.version);
    expect(late.status).toBe(422);
    expect(late.body.errors[0]).toMatchObject({ path: '/data/valid_from', code: 'future_date' });
    expect((await q<{ state: string }>(db, 'SELECT state FROM register_records WHERE id = $1', [rec.id]))[0]!.state).toBe('in_approval');
    expect(await taskRow(db, t.site, 'B3')).toMatchObject({ state: 'open', actual_date: null });
    expect(await q(db, 'SELECT 1 FROM permit_records WHERE id = $1', [rec.entity_id])).toHaveLength(0);   // the whole approval rolled back
  });

  it('refuses a submission whose task is still locked, and needs the task\'s mandatory document slots', async () => {
    const t = await team(app, db, 'permits_hse', 'permits_hse', R);
    const { stageApprove } = await withTasks(t, ['D1'], []);                    // D1 stays locked
    await regCell(db, 'permits_hse_te', R, 'entry', { user: [t.entry.user.id] });   // 0050: an Access - TE permit is entered on the TE stream row
    const rec = await createRec(t, { ...PERMIT_CW, permit_type: 'Access - TE' });
    const locked = await post(t.entry.api, 'permits_hse', rec.id, 'submit', rec.version);
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('invalid_transition');
    expect(locked.body.detail).toContain('D1');

    await open(db, await taskId(db, t.site, 'D1'));
    const dt = await db.query(`INSERT INTO document_types (code, name_en, updated_at) VALUES ($1, 'Test access doc', now()) RETURNING id, code`, [`REGD${Date.now() % 100000}`]);
    const td = await db.query(`SELECT td.id FROM task_definitions td JOIN workflow_definitions w ON w.id = td.workflow_id AND w.version = 1 WHERE td.code = 'D1'`);
    await db.query(`INSERT INTO document_type_placements (doc_type_id, kind, task_def_id) VALUES ($1, 'task', $2)`, [dt.rows[0].id, td.rows[0].id]);
    try {
      const missing = await post(t.entry.api, 'permits_hse', rec.id, 'submit', rec.version);
      expect(missing.status).toBe(422);
      expect(missing.body.code).toBe('mandatory_slots_missing');
      expect(missing.body.missing).toEqual([dt.rows[0].code]);
      const tid = await taskId(db, t.site, 'D1');
      await db.query(`INSERT INTO document_slots (task_id, site_id, region_id, doc_type_id, status) VALUES ($1, $2, $3, $4, 'uploaded')`, [tid, t.site.id, t.region, dt.rows[0].id]);
      let res = await post(t.entry.api, 'permits_hse', rec.id, 'submit', rec.version);
      expect(res.status).toBe(200);
      expect((await q<{ status: string }>(db, 'SELECT status::text AS status FROM document_slots WHERE task_id = $1', [tid]))[0]!.status).toBe('in_review');
      await stageApprove.api.stepUp(stageApprove.user.password);
      res = await post(stageApprove.api, 'permits_hse', rec.id, 'approve', res.body.version);
      expect(res.body.state).toBe('approved');
      expect(await taskRow(db, t.site, 'D1')).toMatchObject({ state: 'approved', actual_date: '2025-12-01' });
      expect((await q<{ status: string }>(db, 'SELECT status::text AS status FROM document_slots WHERE task_id = $1', [tid]))[0]!.status).toBe('approved');
    } finally {
      await db.query('DELETE FROM document_slots WHERE doc_type_id = $1', [dt.rows[0].id]);
      await db.query('DELETE FROM document_type_placements WHERE doc_type_id = $1', [dt.rows[0].id]);
    }
  });

  it('closes B3 with the first approved Access - CW permit; a renewal is a record only (Q57)', async () => {
    const t = await team(app, db, 'permits_hse', 'permits_hse', R);
    const { stageApprove } = await withTasks(t, ['B3'], ['B3']);
    // a permit that is only applied for is not yet the source of B3
    const applied = await createRec(t, { permit_type: 'Access - CW', status: 'Applied', applied_date: '2025-11-20' });
    let res = await post(t.entry.api, 'permits_hse', applied.id, 'submit', applied.version);
    expect(res.body.task).toBeUndefined();
    await t.approve.api.stepUp(t.approve.user.password);
    res = await post(t.approve.api, 'permits_hse', applied.id, 'approve', res.body.version);
    expect(res.body.state).toBe('approved');
    expect((await taskRow(db, t.site, 'B3')).state).toBe('open');

    // the approved version is the source of B3 (Master AL = Valid From)
    const v2 = await post(t.entry.api, 'permits_hse', applied.id, 'versions', res.body.version);
    const v2b = await patch(t.entry.api, 'permits_hse', v2.body.id, v2.body.version, { data: { status: 'Approved', valid_from: '2025-12-01', valid_to: '2030-12-31' } });
    res = await post(t.entry.api, 'permits_hse', v2.body.id, 'submit', v2b.body.version);
    expect(res.body.task.task_code).toBe('B3');
    await stageApprove.api.stepUp(stageApprove.user.password);
    res = await post(stageApprove.api, 'permits_hse', v2.body.id, 'approve', res.body.version);
    expect(res.body.state).toBe('approved');
    expect(await taskRow(db, t.site, 'B3')).toMatchObject({ state: 'approved', actual_date: '2025-12-01' });

    // the renewal (a new version with a later expiry): approved by the register row, B3 keeps its first date
    const v3 = await post(t.entry.api, 'permits_hse', v2.body.id, 'versions', res.body.version);
    const v3b = await patch(t.entry.api, 'permits_hse', v3.body.id, v3.body.version, { data: { valid_from: '2026-06-01', valid_to: '2031-12-31' } });
    res = await post(t.entry.api, 'permits_hse', v3.body.id, 'submit', v3b.body.version);
    expect(res.body.task).toBeUndefined();
    res = await post(t.approve.api, 'permits_hse', v3.body.id, 'approve', res.body.version);
    expect(res.body.state).toBe('approved');
    expect((await taskRow(db, t.site, 'B3')).actual_date).toBe('2025-12-01');
    const permit = await q<{ valid_to: string; record_version: number }>(db, 'SELECT valid_to::text AS valid_to, record_version FROM permit_records WHERE id = $1', [applied.entity_id]);
    expect(permit[0]).toMatchObject({ valid_to: '2031-12-31', record_version: 3 });
  });

  it('closes C1 on the GECOL request date (Q91), C2 on the Power-On date and C4 on the HLC in-service date (0042)', async () => {
    const g = await team(app, db, 'gecol', 'gecol', R);
    const gs = await withTasks(g, ['C1', 'C2'], ['C1']);
    // 0061 (Q146): a GECOL record is approved with its party and an active contract for GECOL
    const rec = await createRec(g, { ...GECOL, installation_finish: '2026-02-01' }, { external_party_id: await partyWithContract(db, { type: 'gecol', scopes: ['GECOL'] }) });
    let res = (await post(g.entry.api, 'gecol', rec.id, 'submit', rec.version)).body;      // the request: the source of C1 (Q91)
    expect(res.task.task_code).toBe('C1');
    await gs.stageApprove.api.stepUp(gs.stageApprove.user.password);
    res = (await post(gs.stageApprove.api, 'gecol', rec.id, 'approve', res.version)).body;
    expect(res.state).toBe('approved');
    expect(await taskRow(db, g.site, 'C1')).toMatchObject({ state: 'approved', actual_date: '2026-01-05' });
    expect((await taskRow(db, g.site, 'C2')).state).toBe('open');
    const v2 = await post(g.entry.api, 'gecol', rec.id, 'versions', res.version);
    const v2b = await patch(g.entry.api, 'gecol', v2.body.id, v2.body.version, { data: { meter_no: 'M-1', power_on_date: '2026-03-03' } });
    res = (await post(g.entry.api, 'gecol', v2.body.id, 'submit', v2b.body.version)).body;
    expect(res.task.task_code).toBe('C2');
    await gs.stageApprove.api.stepUp(gs.stageApprove.user.password);
    res = (await post(gs.stageApprove.api, 'gecol', v2.body.id, 'approve', res.version)).body;
    expect(res.state).toBe('approved');
    expect(await taskRow(db, g.site, 'C2')).toMatchObject({ state: 'approved', actual_date: '2026-03-03' });

    const h = await team(app, db, 'hlc', 'hlc', R);
    const hs = await withTasks(h, ['C4'], ['C4']);
    // 0063 (Q148): execution needs the approved HLC purchase request of the site; it is planted as approved here (its own approval is tested in hlc-procurement)
    await db.query(`INSERT INTO register_records (entity_id, register_key, site_id, region_id, state, is_current, levels_required, current_level, submitted_at, approved_at, data)
      VALUES (gen_random_uuid(), 'procurement', $1, $2, 'approved', true, 2, 2, now(), now(),
              '{"scope": "HLC", "pr_no": "HPR-Q148", "pr_date": "2026-01-05", "hlc_approval_date": "2026-01-12", "order_status": "Open"}')`, [h.site.id, h.region]);
    const hrec = await createRec(h, { ...HLC, installation_date: '2026-02-10', tx_link_tested_date: '2026-02-15', in_service_date: '2026-02-20' });
    let hr = (await post(h.entry.api, 'hlc', hrec.id, 'submit', hrec.version)).body;
    expect(hr.task.task_code).toBe('C4');
    await hs.stageApprove.api.stepUp(hs.stageApprove.user.password);
    hr = (await post(hs.stageApprove.api, 'hlc', hrec.id, 'approve', hr.version)).body;
    expect(hr.state).toBe('approved');
    expect(await taskRow(db, h.site, 'C4')).toMatchObject({ state: 'approved', actual_date: '2026-02-20' });
  });
});

describe('GECOL and HLC: one logical record per site, new requests are versions (Q55, Q56)', () => {
  it('refuses a second record for the site, versions the first, keeps the approved one in force until the new one is approved', async () => {
    const t = await team(app, db, 'gecol', 'gecol', R);
    const rec = await createRec(t, GECOL, { external_party_id: await partyWithContract(db, { type: 'gecol', scopes: ['GECOL'] }) });   // 0061 (Q146)
    const dup = await t.entry.api.call('post', recPath('gecol'), { site_id: t.site.id, data: GECOL });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('duplicate');
    expect(dup.body.existing_id).toBe(rec.id);
    const early = await post(t.entry.api, 'gecol', rec.id, 'versions', rec.version);
    expect(early.status).toBe(409);                                                          // only an approved record gets a new version

    const approved = await approveAll(t, rec.id, rec.version);
    expect(approved.is_current).toBe(true);
    const edit = await patch(t.entry.api, 'gecol', rec.id, approved.version, { data: { remark: 'x' } });
    expect(edit.status).toBe(409);                                                           // an approved record is changed by a new version
    expect((await t.entry.api.call('get', recPath('gecol', rec.id))).body.allowed_actions).toContain('new_version');
    const noRight = await post(t.review.api, 'gecol', rec.id, 'versions', approved.version);
    expect(noRight.status).toBe(403);

    const v2 = await post(t.entry.api, 'gecol', rec.id, 'versions', approved.version);
    expect(v2.status).toBe(201);
    expect(v2.body).toMatchObject({ version_no: 2, supersedes_id: rec.id, state: 'entry', entity_id: rec.entity_id, is_current: false });
    expect(v2.body.data.pr_no).toBe('GP-1');
    expect((await post(t.entry.api, 'gecol', rec.id, 'versions', approved.version)).status).toBe(409);   // an open version exists
    const v2b = await patch(t.entry.api, 'gecol', v2.body.id, v2.body.version, { data: { pr_no: 'GP-2', request_date: '2026-04-01' } });
    expect((await q<{ pr_no: string }>(db, 'SELECT pr_no FROM gecol_records WHERE site_id = $1', [t.site.id]))[0]!.pr_no).toBe('GP-1');   // the approved version stays in force

    const list = await t.entry.api.call('get', recPath('gecol') + `?site_id=${t.site.id}`);
    expect(list.body.items.map((i: { version_no: number }) => i.version_no)).toEqual([2]);       // the latest version of the logical record
    const all = await t.entry.api.call('get', recPath('gecol') + `?site_id=${t.site.id}&all_versions=true`);
    expect(all.body.items.map((i: { version_no: number }) => i.version_no).sort()).toEqual([1, 2]);
    const versions = await t.entry.api.call('get', recPath('gecol', v2.body.id, '/versions'));
    expect(versions.body.items.map((i: { version_no: number }) => i.version_no)).toEqual([2, 1]);

    await approveAll(t, v2.body.id, v2b.body.version);
    const typed = await q<{ pr_no: string; record_version: number }>(db, 'SELECT pr_no, record_version FROM gecol_records WHERE site_id = $1', [t.site.id]);
    expect(typed).toEqual([{ pr_no: 'GP-2', record_version: 2 }]);                                // still one row per site
    const cur = await q<{ version_no: number }>(db, 'SELECT version_no FROM register_records WHERE entity_id = $1 AND is_current', [rec.entity_id]);
    expect(cur).toEqual([{ version_no: 2 }]);

    // the GECOL request counts as a purchase request (Q56); the HLC register holds execution only since 0042 (its request is a Procurement record)
    const h = await team(app, db, 'hlc', 'hlc', R);
    await approveAll(h, (await createRec(h, HLC)).id, 1);
    const prs = await q<{ register_key: string }>(db, `SELECT register_key FROM v_purchase_requests WHERE site_id = ANY($1::uuid[]) ORDER BY register_key`, [[t.site.id, h.site.id]]);
    expect(prs.map((p) => p.register_key)).toEqual(['gecol']);
  });

  it('frees the slot of a site when the first version is voided, and lets only a holder of delete (with step-up) void', async () => {
    const t = await team(app, db, 'hlc', 'hlc', R);
    const rec = await createRec(t, HLC);
    const noDelete = await post(t.entry.api, 'hlc', rec.id, 'void', rec.version, { reason: 'wrong site' });
    expect(noDelete.status).toBe(403);
    const admin = await plainAdmin(app, db);
    expect((await post(admin.api, 'hlc', rec.id, 'void', rec.version, {})).status).toBe(422);        // a reason is needed
    const voided = await post(admin.api, 'hlc', rec.id, 'void', rec.version, { reason: 'wrong site' });
    expect(voided.status).toBe(200);
    expect(voided.body.state).toBe('voided');
    expect((await createRec(t, HLC)).state).toBe('entry');                                           // the site can have a request again
    const second = await t.entry.api.call('post', recPath('hlc'), { site_id: t.site.id, data: { ...HLC, remark: 'HR-9' } });
    expect(second.status).toBe(409);                                                                 // but only one open request
    const other = await team(app, db, 'hlc', 'hlc', R);
    const ap = await approveAll(other, (await createRec(other, HLC)).id, 1);
    expect((await post(admin.api, 'hlc', ap.id, 'void', ap.version, { reason: 'too late' })).status).toBe(409);   // an approved record is corrected by a version
  });
});

describe('Record rename (AH-55)', () => {
  const qcCode = () => `QC-${randomUUID().slice(0, 8).toUpperCase()}`;
  const makeQc = async (t: Team, code: string) => createRec(t, { record_code: code, description: 'cover too thin' }, { record_type: 'qc' });

  it('renames a record, audits it, and the Related panel shows the new code', async () => {
    const t = await team(app, db, 'quality', 'quality', R);
    const admin = await plainAdmin(app, db);
    const before = qcCode();
    const rec = await makeQc(t, before);
    const after = qcCode();
    const renamed = await post(admin.api, 'quality', rec.id, 'rename', rec.version, { new_code: after, reason: 'wrong code' });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect((renamed.body.data as { record_code: string }).record_code).toBe(after);
    expect(renamed.body.version).toBe(rec.version + 1);
    const au = await q<{ action: string; before: { data: { record_code: string } }; after: { data: { record_code: string } } }>(db, `SELECT action, before, after FROM audit_log WHERE entity_type = 'register_record' AND entity_id = $1 AND action = 'register_record_rename'`, [rec.id]);
    expect(au).toHaveLength(1);
    expect(au[0]!.before.data.record_code).toBe(before);
    expect(au[0]!.after.data.record_code).toBe(after);
    // the link title follows live: the Related panel of the site shows the new code
    const rel = await admin.api.call('get', `/entities/site/${t.site.id}/related`);
    expect(rel.status, JSON.stringify(rel.body)).toBe(200);
    const titles = (rel.body.groups as { items?: { id: string; title: string }[] }[]).flatMap((g) => g.items ?? []).filter((i) => i.id === rec.entity_id).map((i) => i.title);
    expect(titles).toContain(after);
  });

  it('refuses a duplicate code, the same code, and a missing reason', async () => {
    const t = await team(app, db, 'quality', 'quality', R);
    const admin = await plainAdmin(app, db);
    const a = await makeQc(t, qcCode());
    const b = await makeQc(t, qcCode());
    const bCode = (b.data as { record_code: string }).record_code;
    expect((await post(admin.api, 'quality', a.id, 'rename', a.version, { new_code: bCode, reason: 'take the other code' })).status).toBe(422);
    expect((await post(admin.api, 'quality', a.id, 'rename', a.version, { new_code: (a.data as { record_code: string }).record_code, reason: 'same code' })).status).toBe(422);
    expect((await post(admin.api, 'quality', a.id, 'rename', a.version, { new_code: qcCode() })).status).toBe(422);
  });

  it('renames a record of a register that had no record code before (migration 8004, every register has the column)', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const admin = await plainAdmin(app, db);
    const rec = await createRec(t, PROC);
    expect((rec.data as { record_code?: string }).record_code).toBeUndefined();
    const code = `PR-${randomUUID().slice(0, 8).toUpperCase()}`;
    const renamed = await post(admin.api, 'procurement', rec.id, 'rename', rec.version, { new_code: code, reason: 'first code' });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect((renamed.body.data as { record_code: string }).record_code).toBe(code);
    expect(renamed.body.version).toBe(rec.version + 1);
    // the same code in the same register is refused, in another register it is allowed
    const other = await createRec(t, PROC);
    expect((await post(admin.api, 'procurement', other.id, 'rename', other.version, { new_code: code, reason: 'same code again' })).status).toBe(422);
  });

  it('gives every register the optional record_code column, and a hidden column turns the rename off', async () => {
    const miss = await q<{ register_key: string }>(db, `SELECT d.register_key FROM register_definitions d WHERE NOT EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = d.register_key AND f.code = 'record_code' AND f.is_active)`);
    expect(miss).toEqual([]);
    const col = await q<{ required: boolean; in_template: boolean; in_list: boolean }>(db, `SELECT required, in_template, in_list FROM register_fields WHERE register_key = 'procurement' AND code = 'record_code'`);
    expect(col[0]).toMatchObject({ required: false, in_template: false, in_list: false });
    // a register created later gets the column too (trigger on register_definitions)
    const key = 'rc_trigger_probe';
    await db.query(`INSERT INTO register_definitions (register_key, name_en, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order, is_active) VALUES ($1, $1, $1, 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, false, 9999, true)`, [key]);
    try {
      expect(await q(db, `SELECT 1 FROM register_fields WHERE register_key = $1 AND code = 'record_code' AND is_active`, [key])).toHaveLength(1);
    } finally {
      await db.query(`DELETE FROM register_definitions WHERE register_key = $1`, [key]);
    }
    // the System Admin hides the column in Settings: the rename is refused for that register until it is shown again
    const t = await team(app, db, 'procurement', 'procurement', R);
    const admin = await plainAdmin(app, db);
    const rec = await createRec(t, PROC);
    await db.query(`UPDATE register_fields SET is_active = false WHERE register_key = 'procurement' AND code = 'record_code'`);
    try {
      expect((await post(admin.api, 'procurement', rec.id, 'rename', rec.version, { new_code: `PR-${randomUUID().slice(0, 8)}`, reason: 'hidden' })).status).toBe(422);
    } finally {
      await db.query(`UPDATE register_fields SET is_active = true WHERE register_key = 'procurement' AND code = 'record_code'`);
    }
  });

  it('refuses a rename without step-up and on an approved record', async () => {
    const t = await team(app, db, 'quality', 'quality', R);
    const admin = await plainAdmin(app, db);
    const rec = await makeQc(t, qcCode());
    expect((await post(t.entry.api, 'quality', rec.id, 'rename', rec.version, { new_code: qcCode(), reason: 'no step-up' })).status).toBe(401);
    const approved = await approveAll(t, rec.id, rec.version);
    expect((await post(admin.api, 'quality', approved.id, 'rename', approved.version, { new_code: qcCode(), reason: 'too late' })).status).toBe(409);
  });
});

describe('Permits & HSE: expiry choice, N/A, stop work, approver from the approval (Q45, Q57, Q63c)', () => {
  const submitCodes = async (t: Team, data: Record<string, unknown>): Promise<string[]> => {
    const rec = await createRec(t, data);
    const r = await post(t.entry.api, 'permits_hse', rec.id, 'submit', rec.version);
    expect(r.status).toBe(422);
    return r.body.errors.map((e: { code: string }) => e.code).sort();
  };

  it('applies the expiry choice, N/A reason, PTW-only fields and date order', async () => {
    const t = await team(app, db, 'permits_hse', 'permits_hse', R);
    // 0054 (Q220): Civil Aviation permits are entered on the Acquisition / RF & Design stream row
    await regCell(db, 'permits_hse_acq', R, 'entry', { user: [t.entry.user.id] });
    await regCell(db, 'permits_hse_acq', R, 'approve', { user: [t.approve.user.id] });
    expect(await submitCodes(t, { permit_type: 'Access - CW', status: 'Approved', valid_from: '2025-12-01' })).toEqual(['required']);       // the type expires: Valid To needed
    expect(await submitCodes(t, { permit_type: 'Civil Aviation Authority Permit', status: 'Approved', valid_from: '2025-12-01', valid_to: '2030-01-01' })).toEqual(['permanent']);
    expect(await submitCodes(t, { permit_type: 'Access - CW', status: 'Approved', has_expiry: false, valid_from: '2025-12-01', valid_to: '2030-01-01' })).toEqual(['permanent']);
    expect(await submitCodes(t, { permit_type: 'Access - CW', status: 'Approved', valid_from: '2026-05-01', valid_to: '2026-04-01' })).toEqual(['before_valid_from']);
    expect(await submitCodes(t, { permit_type: 'Access - CW', status: 'N/A' })).toEqual(['required']);
    expect(await submitCodes(t, { permit_type: 'Access - CW', status: 'Applied', na_reason: 'x' })).toEqual(['not_applicable']);
    expect(await submitCodes(t, { permit_type: 'Access - CW', status: 'Applied', stop_work: true, loto: 'Done' })).toEqual(['ptw_only', 'ptw_only']);
    expect(await submitCodes(t, { permit_type: 'PTW - CW', status: 'Applied', stop_lifted_date: '2026-01-02' })).toEqual(['no_stop_work']);
    const permanent = await createRec(t, { permit_type: 'Civil Aviation Authority Permit', status: 'Approved', valid_from: '2025-12-01' });
    const res = await approveAll(t, permanent.id, permanent.version);
    expect(res.state).toBe('approved');
    const typed = await q<{ has_expiry: boolean; valid_to: string | null }>(db, 'SELECT has_expiry, valid_to::text AS valid_to FROM permit_records WHERE id = $1', [permanent.entity_id]);
    expect(typed[0]).toEqual({ has_expiry: false, valid_to: null });                                  // the type gives the default of the choice
  });

  it('fills the N/A approver from the final approval, never from the form', async () => {
    const t = await team(app, db, 'permits_hse', 'permits_hse', R);
    const typed = await t.entry.api.call('post', recPath('permits_hse'), { site_id: t.site.id, data: { permit_type: 'Access - Survey', permit_stream: 'CW', status: 'N/A', na_reason: 'no survey needed', na_approved_by: 'Me' } });
    expect(typed.status).toBe(422);
    expect(typed.body.errors[0].code).toBe('field_read_only');
    const rec = await createRec(t, { permit_type: 'Access - Survey', permit_stream: 'CW', status: 'N/A', na_reason: 'no survey needed' });   // 0054: the stream of a survey is chosen (D220b)
    const res = await approveAll(t, rec.id, rec.version);
    expect(res.data.na_approved_by).toBe(t.approve.user.name);
    const row = await q<{ na_approved_by: string; status: string }>(db, 'SELECT na_approved_by, status FROM permit_records WHERE id = $1', [rec.entity_id]);
    expect(row[0]).toEqual({ na_approved_by: t.approve.user.name, status: 'N/A' });
  });

  it('keeps gate_eval working: only approved permits count, and a stop work holds the gate until its lift is approved', async () => {
    const t = await team(app, db, 'permits_hse', 'permits_hse', R);
    const site = t.site;
    await makeTask(db, site, 'MS2', 'approved', { actualDate: '2026-01-04' });
    await makeTask(db, site, 'B10', 'approved', { actualDate: '2026-01-04' });
    await makeTask(db, site, 'B11', 'approved', { actualDate: '2026-01-04' });
    await open(db, await makeTask(db, site, 'MS3', 'locked'));
    const gate = async (): Promise<{ status: string; reasons: { ref_code: string | null }[] }> =>
      (await q<{ status: string; reasons: { ref_code: string | null }[] }>(db, `SELECT status, reasons FROM gate_eval($1, 'G3')`, [site.id]))[0]!;
    const refs = async (): Promise<(string | null)[]> => (await gate()).reasons.map((r) => r.ref_code).sort();

    const access = await createRec(t, PERMIT_CW);
    expect(await refs()).toEqual(['Access - CW', 'PTW - CW']);                                         // a draft counts for nothing
    await post(t.entry.api, 'permits_hse', access.id, 'submit', access.version);
    expect(await refs()).toEqual(['Access - CW', 'PTW - CW']);                                         // nor a record in review
    const cur = await t.entry.api.call('get', recPath('permits_hse', access.id));
    let res = cur;
    await t.approve.api.stepUp(t.approve.user.password);
    res = await post(t.approve.api, 'permits_hse', access.id, 'approve', res.body.version);
    expect(res.body.state).toBe('approved');
    expect(await refs()).toEqual(['PTW - CW']);                                                        // approved: counted

    const ptw = await createRec(t, { permit_type: 'PTW - CW', status: 'Approved', valid_from: '2025-12-01', valid_to: '2034-12-31', stop_work: true });
    const ptwDone = await approveAll(t, ptw.id, ptw.version);
    expect(await refs()).toContain('PTW - CW');                                                        // stop work, no lift: the gate stays held
    expect((await gate()).status).not.toBe('open');
    const v2 = await post(t.entry.api, 'permits_hse', ptw.id, 'versions', ptwDone.version);
    const v2b = await patch(t.entry.api, 'permits_hse', v2.body.id, v2.body.version, { data: { stop_lifted_date: '2026-01-02' } });
    await approveAll(t, v2.body.id, v2b.body.version);
    expect(await refs()).toEqual([]);
    expect((await gate()).status).toBe('open');
  });
});

describe('region scope (B3) and rows without a site (Q69)', () => {
  it('shows a record only to people who hold the module in its region', async () => {
    const t7 = await team(app, db, 'procurement', 'procurement', 7);
    const t6 = await team(app, db, 'procurement', 'procurement', 6);
    const r7 = await createRec(t7, PROC);
    const r6 = await createRec(t6, { ...PROC, pr_no: 'PR-6' });
    // team() writes the cells of the region it is called for: both regions have their own holders now
    const list7 = await t7.entry.api.call('get', recPath('procurement'));
    expect(list7.body.items.map((i: { id: string }) => i.id)).toContain(r7.id);
    expect(list7.body.items.map((i: { id: string }) => i.id)).not.toContain(r6.id);
    expect(list7.body.items.every((i: { region_id: number }) => i.region_id === 7)).toBe(true);
    expect((await t7.entry.api.call('get', recPath('procurement', r6.id))).status).toBe(404);
    expect((await t7.entry.api.call('get', recPath('procurement') + '?region_id=6')).body.items).toEqual([]);
    expect((await t7.entry.api.call('get', recPath('procurement') + `?site_id=${t6.site.id}`)).body.items).toEqual([]);
    expect((await post(t7.entry.api, 'procurement', r6.id, 'submit', r6.version)).status).toBe(404);
    expect((await patch(t7.entry.api, 'procurement', r6.id, r6.version, { data: { remark: 'x' } })).status).toBe(404);
    // scopes never cross: procurement in region 7 plus gecol in region 6 shows no procurement in region 6
    const mixed = await actor(app, db, { grants: [...G('procurement', 'view')], regions: [7], modules: null });
    await mixed.api.call('get', recPath('procurement'));
    expect((await mixed.api.call('get', recPath('procurement', r6.id))).status).toBe(404);
    const admin = await plainAdmin(app, db);
    const both = await admin.api.call('get', recPath('procurement') + '?limit=200');
    expect(both.body.items.map((i: { id: string }) => i.id)).toEqual(expect.arrayContaining([r7.id, r6.id]));
    const filtered = await admin.api.call('get', recPath('procurement') + '?q=PR-6&state=entry');
    expect(filtered.body.items.map((i: { id: string }) => i.id)).toContain(r6.id);
    expect(filtered.body.items.map((i: { id: string }) => i.id)).not.toContain(r7.id);
    expect((await admin.api.call('get', recPath('procurement') + '?state=bogus')).status).toBe(422);
    const page = await admin.api.call('get', recPath('procurement') + '?limit=1');
    expect(page.body.page.next_cursor).not.toBeNull();
    const next = await admin.api.call('get', recPath('procurement') + `?limit=1&cursor=${page.body.page.next_cursor}`);
    expect(next.body.items[0].id).not.toBe(page.body.items[0].id);
  });

  it('lets a row without a site be seen by anyone who holds the module, whatever their regions (framework, Q69)', async () => {
    // a global row (risks) and a region-limited session
    const reg = await db.query(`SELECT 1 FROM register_definitions WHERE register_key = 'risks'`);
    expect(reg.rowCount).toBe(1);
    {
      const u = await actor(app, db, { level: 'entry', grants: G('risks', 'view', 'create'), regions: [6], modules: null });
      // migration 0020 seeds a global entry cell for this row (the Matrix suite reads it): add the holder to it and take only that holder away again
      const existed = await q<{ id: string }>(db, `SELECT id FROM matrix_cells WHERE register_key = 'risks' AND level = 1 AND region_id IS NULL`);
      if (existed.length === 0) await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('risks', 1, 'any_one', NULL, true, now())`);
      const cell = await q<{ id: string }>(db, `SELECT id FROM matrix_cells WHERE register_key = 'risks' AND level = 1 AND region_id IS NULL`);
      await db.query('INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, $2::"AssigneeKind", $3)', [cell[0]!.id, 'user', u.user.id]);
      const made = await u.api.call('post', recPath('risks'), { data: {} });
      expect(made.status).toBe(201);
      expect(made.body.region_id).toBeNull();
      const other = await actor(app, db, { grants: G('risks', 'view'), regions: [1], modules: null });
      expect((await other.api.call('get', recPath('risks', made.body.id))).status).toBe(200);
      const nobody = await actor(app, db, { grants: G('procurement', 'view'), regions: [1], modules: null });
      expect((await nobody.api.call('get', recPath('risks', made.body.id))).status).toBe(403);
      await db.query('DELETE FROM matrix_cell_assignees WHERE cell_id = $1 AND kind = $2::"AssigneeKind" AND ref_id = $3', [cell[0]!.id, 'user', u.user.id]);
      if (existed.length === 0) await db.query(`DELETE FROM matrix_cells WHERE id = $1`, [cell[0]!.id]);
    }
  });
});

describe('the database refuses every write that does not come from a reg_* function', () => {
  it('denies direct writes and the internal functions to the application role, and filters reads by region', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const rec = await createRec(t, PROC);
    await approveAll(t, rec.id, rec.version);
    const appDb = new PgClient({ connectionString: process.env.TEST_DATABASE_URL });
    await appDb.connect();
    try {
      const refused = async (sql: string): Promise<string> => {
        try {
          await appDb.query(sql);
          return 'allowed';
        } catch (e) {
          return (e as { code?: string }).code ?? 'error';
        }
      };
      expect(await refused(`INSERT INTO register_records (entity_id, register_key, site_id, region_id) VALUES (gen_random_uuid(), 'procurement', '${t.site.id}', ${R})`)).toBe('42501');
      expect(await refused(`UPDATE register_records SET state = 'approved' WHERE id = '${rec.id}'`)).toBe('42501');
      expect(await refused(`DELETE FROM register_steps WHERE record_id = '${rec.id}'`)).toBe('42501');
      expect(await refused(`UPDATE procurement_records SET order_status = 'Hacked' WHERE site_id = '${t.site.id}'`)).toBe('42501');
      expect(await refused(`UPDATE permit_records SET status = 'Approved'`)).toBe('42501');
      expect(await refused(`DELETE FROM gecol_records`)).toBe('42501');
      expect(await refused(`UPDATE register_fields SET required = false`)).toBe('42501');
      expect(await refused(`SELECT reg_apply('${rec.id}')`)).toBe('42501');
      expect(await refused(`SELECT reg_complete('${rec.id}', NULL, 'approve', NULL, true)`)).toBe('42501');
      // without a signed-in actor the writers refuse
      expect(await refused(`SELECT reg_save_record('procurement', NULL, NULL, '${t.site.id}', NULL, '{}', NULL, NULL, false)`)).not.toBe('allowed');
      // row level security: a session limited to region 6 sees nothing of region 7
      // (migration 0069: the regions come from the user's assignments, through a signed context; the settings are not read)
      const inRegion = async (region: number): Promise<string> => {
        const u = await makeUser(db, { status: 'active' });
        const role = await ensureRole(db, 'RLS_REGION_ROLE');
        await db.query('BEGIN');
        const as = await db.query(`INSERT INTO user_role_assignments (user_id, role_id, permission_level, team, all_regions, all_modules, valid_from)
          VALUES ($1, $2, 'view', 'none', false, true, now() - interval '1 hour') RETURNING id`, [u.id, role]);
        await db.query('INSERT INTO user_role_assignment_regions (assignment_id, region_id) VALUES ($1, $2)', [as.rows[0].id, region]);
        await db.query('COMMIT');
        return u.id;
      };
      const countAs = async (userId: string): Promise<{ plain: number; typed: number }> => {
        await appDb.query('BEGIN');
        await beginAs(appDb, userId);
        await appDb.query(`SELECT set_config('app.region_ids', '*', true)`); // a forged widening changes nothing
        const plain = await appDb.query(`SELECT count(*)::int AS n FROM register_records WHERE site_id = '${t.site.id}'`);
        const typed = await appDb.query(`SELECT count(*)::int AS n FROM procurement_records WHERE site_id = '${t.site.id}'`);
        await appDb.query('ROLLBACK');
        return { plain: plain.rows[0].n, typed: typed.rows[0].n };
      };
      const other = await countAs(await inRegion(6));
      expect(other).toEqual({ plain: 0, typed: 0 });
      const own = await countAs(await inRegion(R));
      expect(own.plain).toBeGreaterThan(0);
    } finally {
      await appDb.end();
    }
  });
});
