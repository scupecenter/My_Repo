import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { createRec, patch, team } from './reg-helpers';
import { credentialWarnings, slaDueDate, withSlaDueDate, workOrderAiDraft, workOrderErrors, workOrderSettings, workOrderSummary, WORK_ORDER_SEED } from '../src/registers/work-orders.rules';

/** Migration 8102: field work orders (ISDP-02) + subcontractor chain and ESAR acceptance (ISDP-03). */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const closed = {
  wo_no: 'WO-1', title: 'Fix feeder', status: 'Closed', priority: 'High', reported_date: '2026-12-01',
  executor_type: 'Subcontractor', executor_ref: 'exec-1', verifier_ref: 'ver-1', verification_result: 'Passed',
  before_evidence: 'photo-before', closure_evidence: 'photo-after', gps_lat: 32.9, gps_lng: 13.18,
  offline_captured_at: '2026-12-02T10:30:00Z', actual_end: '2026-12-02',
  contractor_record_id: 'main-1', subcontractor_record_id: 'sub-1', subcontract_tier: 1,
  subcontract_approval_ref: 'APR-1', flow_down_terms: 'same SLA and HSE', contract_ref: 'CT-1',
  procurement_record_id: 'po-1', budget_amount: 1000, claimed_amount: 800, paid_amount: 800, payment_state: 'Paid',
  esar_no: 'ESAR-1', esar_result: 'Accepted', esar_date: '2026-12-03', esar_acceptor_ref: 'acc-1',
  subcontractor_qualification_ref: 'QUAL-1', subcontractor_qualification_expiry: '2027-06-01',
  subcontractor_insurance_ref: 'INS-1', subcontractor_insurance_expiry: '2027-06-01',
  subcontractor_performance_score: 88, subcontractor_performance_rating: 'Excellent',
  subcontractor_performance_evaluator_ref: 'eval-1', subcontractor_performance_date: '2026-12-03',
  subcontractor_performance_notes: 'On time, clean ESAR', subcontractor_performance_evidence_ref: 'EV-1',
};

describe('work order rules (ISDP-02/03)', () => {
  it('a complete subcontractor work order with ESAR passes every gate', () => {
    expect(workOrderErrors(WORK_ORDER_SEED, closed)).toEqual([]);
  });
  it('closure without evidence, independent verifier or ESAR is refused', () => {
    const e = workOrderErrors(WORK_ORDER_SEED, { ...closed, closure_evidence: '', verifier_ref: 'exec-1', esar_result: 'Pending' });
    expect(e).toContain('closure_evidence_required');
    expect(e).toContain('verifier_not_independent');
    expect(e).toContain('esar_required_on_close');
    expect(e).toContain('esar_required_for_payment');
  });
  it('closure needs before evidence, GPS and the offline capture time, each relaxable only by its setting', () => {
    const bare = { ...closed, before_evidence: '', gps_lat: undefined, gps_lng: undefined, offline_captured_at: '' };
    expect(workOrderErrors(WORK_ORDER_SEED, bare)).toEqual(expect.arrayContaining([
      'before_evidence_required', 'gps_required', 'offline_captured_at_required',
    ]));
    expect(workOrderErrors(WORK_ORDER_SEED, { ...closed, gps_lng: undefined })).toContain('gps_required');
    expect(workOrderErrors(WORK_ORDER_SEED, { ...closed, offline_captured_at: 'not-a-time' })).toContain('offline_captured_at_invalid');
    expect(workOrderErrors(WORK_ORDER_SEED, { ...closed, status: 'Resolved', before_evidence: '' })).toContain('before_evidence_required');
    const relaxed = workOrderSettings({ work_orders: {
      require_before_evidence_on_close: false, require_gps_on_close: false, require_offline_capture_on_close: false,
    } });
    expect(workOrderErrors(relaxed, bare)).toEqual([]);
    // GPS 0/0 is a real fix, not a missing one
    expect(workOrderErrors(WORK_ORDER_SEED, { ...closed, gps_lat: 0, gps_lng: 0 })).toEqual([]);
  });
  it('a subcontractor must be explicit: named, tiered, approved, flow-down, main contractor kept', () => {
    const e = workOrderErrors(WORK_ORDER_SEED, { ...closed, subcontractor_record_id: '', subcontract_tier: 9, subcontract_approval_ref: '', flow_down_terms: '', contractor_record_id: '' });
    expect(e).toEqual(expect.arrayContaining(['subcontractor_required', 'subcontract_tier_exceeded', 'subcontract_approval_required', 'flow_down_terms_required', 'main_contractor_required']));
  });
  it('payment stays inside claimed and budget, and needs contract and PO', () => {
    const e = workOrderErrors(WORK_ORDER_SEED, { ...closed, paid_amount: 2000, contract_ref: '', contract_boq_record_id: '', procurement_record_id: '', po_no: '' });
    expect(e).toEqual(expect.arrayContaining(['paid_exceeds_claimed', 'budget_exceeded', 'contract_required_for_payment', 'po_required_for_payment']));
  });
  it('any paid amount above zero needs claimed, contract, PO, ESAR, budget and Approved/Paid state', () => {
    // The bypass: money paid while NotClaimed (or with no state at all) and
    // no claimed amount, contract, PO, ESAR or budget must never pass.
    for (const payment_state of ['NotClaimed', 'Claimed', 'Withheld', '', undefined]) {
      const e = workOrderErrors(WORK_ORDER_SEED, {
        ...closed, status: 'Assigned', payment_state, paid_amount: 500,
        claimed_amount: undefined, budget_amount: undefined,
        contract_ref: '', contract_boq_record_id: '', procurement_record_id: '', po_no: '',
        esar_no: '', esar_result: 'Pending', esar_date: '', esar_acceptor_ref: '',
      });
      expect(e).toEqual(expect.arrayContaining([
        'payment_state_required_for_paid', 'claimed_amount_required', 'contract_required_for_payment',
        'po_required_for_payment', 'esar_required_for_payment', 'budget_amount_required',
      ]));
    }
    // Each leg on its own, with everything else in place
    expect(workOrderErrors(WORK_ORDER_SEED, { ...closed, claimed_amount: 700 })).toContain('paid_exceeds_claimed');
    expect(workOrderErrors(WORK_ORDER_SEED, { ...closed, budget_amount: 700 })).toContain('budget_exceeded');
    expect(workOrderErrors(WORK_ORDER_SEED, { ...closed, payment_state: 'Approved' })).toEqual([]);
    expect(workOrderErrors(WORK_ORDER_SEED, { ...closed, paid_amount: 0, payment_state: 'NotClaimed' })).toEqual([]);
    // Relaxing the approval settings cannot relax money already paid
    const relaxed = workOrderSettings({ work_orders: { payment_requires_esar: false, budget_overrun_blocks_payment: false } });
    const e = workOrderErrors(relaxed, { ...closed, esar_result: 'Pending', budget_amount: 700 });
    expect(e).toEqual(expect.arrayContaining(['esar_required_for_payment', 'budget_exceeded']));
  });
  it('expired subcontractor qualification or insurance blocks active work and warns ahead', () => {
    const active = { ...closed, status: 'Assigned', payment_state: 'NotClaimed', paid_amount: 0, esar_result: 'Pending',
      subcontractor_qualification_expiry: '2026-12-01', subcontractor_insurance_expiry: '2026-12-20' };
    const e = workOrderErrors(WORK_ORDER_SEED, active, '2026-12-10');
    expect(e).toContain('subcontractor_qualification_expired');
    expect(e).not.toContain('subcontractor_insurance_expired');
    expect(credentialWarnings(WORK_ORDER_SEED, active, '2026-12-10')).toEqual([
      { kind: 'qualification', expiry: '2026-12-01', state: 'expired', days_left: -9 },
      { kind: 'insurance', expiry: '2026-12-20', state: 'expiring', days_left: 10 },
    ]);
    const missing = workOrderErrors(WORK_ORDER_SEED, { ...active, subcontractor_qualification_ref: '', subcontractor_qualification_expiry: '', subcontractor_insurance_ref: '', subcontractor_insurance_expiry: 'not-a-date' }, '2026-12-10');
    expect(missing).toEqual(expect.arrayContaining([
      'subcontractor_qualification_required', 'subcontractor_qualification_expiry_required',
      'subcontractor_insurance_required', 'subcontractor_insurance_expiry_invalid',
    ]));
    const relaxed = workOrderSettings({ work_orders: { require_subcontractor_qualification: false, require_subcontractor_insurance: false, block_expired_subcontractor_credentials: false, credential_expiry_warn_days: 7 } });
    expect(workOrderErrors(relaxed, active, '2026-12-10')).not.toContain('subcontractor_qualification_expired');
    expect(credentialWarnings(relaxed, active, '2026-12-10')).toEqual([
      { kind: 'qualification', expiry: '2026-12-01', state: 'expired', days_left: -9 },
    ]);
    const sum = workOrderSummary([active], '2026-12-10');
    expect(sum).toMatchObject({ qualification_expired: 1, qualification_expiring: 0, insurance_expiring: 1, insurance_expired: 0 });
    expect(workOrderAiDraft(WORK_ORDER_SEED, active, '2026-12-10').credential_warnings).toHaveLength(2);
  });
  it('closing a subcontractor work order needs an explicit independent performance evaluation', () => {
    const none = workOrderErrors(WORK_ORDER_SEED, { ...closed, subcontractor_performance_score: undefined, subcontractor_performance_rating: '', subcontractor_performance_evaluator_ref: '', subcontractor_performance_date: '', subcontractor_performance_notes: '', subcontractor_performance_evidence_ref: '' }, '2026-12-10');
    expect(none).toEqual(expect.arrayContaining(['performance_score_required', 'performance_rating_required', 'performance_evaluator_required', 'performance_date_required', 'performance_notes_required', 'performance_evidence_required']));
    const noNotes = workOrderErrors(WORK_ORDER_SEED, { ...closed, subcontractor_performance_notes: '', subcontractor_performance_evidence_ref: '' }, '2026-12-10');
    expect(noNotes).toEqual(expect.arrayContaining(['performance_notes_required', 'performance_evidence_required']));
    const bad = workOrderErrors(WORK_ORDER_SEED, { ...closed, subcontractor_performance_score: 40, subcontractor_performance_rating: 'Excellent', subcontractor_performance_evaluator_ref: 'exec-1' }, '2026-12-10');
    expect(bad).toEqual(expect.arrayContaining(['performance_rating_score_mismatch', 'performance_evaluator_not_independent']));
    expect(workOrderErrors(WORK_ORDER_SEED, { ...closed, subcontractor_performance_score: 101 }, '2026-12-10')).toContain('performance_score_invalid');
    const sum = workOrderSummary([closed, { ...closed, wo_no: 'WO-9', subcontractor_performance_score: 40, subcontractor_performance_rating: 'Poor' }], '2026-12-10');
    expect(sum).toMatchObject({ performance_evaluated: 2, performance_average_score: 64, performance_low: 1, performance_by_rating: { Excellent: 1, Poor: 1 } });
    expect(sum.performance_by_subcontractor).toEqual([{ subcontractor_record_id: 'sub-1', evaluated: 2, average_score: 64, low: 1 }]);
    expect(workOrderAiDraft(WORK_ORDER_SEED, closed, '2026-12-10').performance).toMatchObject({ score: 88, rating: 'Excellent', evaluator_ref: 'eval-1' });
  });
  it('SLA due date, summary and AI draft are derived, never hand-written', () => {
    expect(slaDueDate(WORK_ORDER_SEED, { reported_date: '2026-12-01', priority: 'Critical' })).toBe('2026-12-01');
    expect(slaDueDate(WORK_ORDER_SEED, { reported_date: '2026-12-01', priority: 'Low' })).toBe('2026-12-08');
    expect(slaDueDate(WORK_ORDER_SEED, { reported_date: '2026-02-30', priority: 'Low' })).toBeNull();
    // Stored derivation: missing value is filled, an explicit correct value
    // is kept, a stale hand-written value is corrected to the policy date,
    // and an underivable record is left untouched.
    expect(withSlaDueDate(WORK_ORDER_SEED, { reported_date: '2026-12-01', priority: 'High' }).sla_due_date).toBe('2026-12-02');
    expect(withSlaDueDate(WORK_ORDER_SEED, { reported_date: '2026-12-01', priority: 'High', sla_due_date: '2026-12-02' }).sla_due_date).toBe('2026-12-02');
    expect(withSlaDueDate(WORK_ORDER_SEED, { reported_date: '2026-12-01', priority: 'High', sla_due_date: '2027-01-01' }).sla_due_date).toBe('2026-12-02');
    expect(withSlaDueDate(WORK_ORDER_SEED, { priority: 'High', sla_due_date: '2027-01-01' }).sla_due_date).toBe('2027-01-01');
    const sum = workOrderSummary([closed, { ...closed, wo_no: 'WO-2', status: 'Assigned', sla_due_date: '2026-12-01', esar_result: 'Pending' }], '2026-12-10');
    expect(sum).toMatchObject({ total: 2, open: 1, closed: 1, sla_breached: 1, subcontractor: 2, esar_accepted: 1, paid: 1600 });
    expect(workOrderAiDraft(WORK_ORDER_SEED, closed, '2026-12-10')).toMatchObject({ draft: true, blockers: [] });
    expect(workOrderSettings({ work_orders: { ai_draft_enabled: true } }).ai_draft_enabled).toBe(true);
    expect(workOrderSettings(null)).toEqual(WORK_ORDER_SEED);
  });
});

describe('corrective_work_orders register', () => {
  it('is listed with two levels, its ISDP fields, links and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[]).find((r) => r.register_key === 'corrective_work_orders');
    expect(def?.approval_levels).toBe(2);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining([
      'wo_no', 'work_type', 'executor_type', 'verifier_ref', 'subcontractor_record_id', 'subcontract_tier',
      'contract_boq_record_id', 'procurement_record_id', 'budget_amount', 'payment_state', 'esar_no', 'esar_result',
      'closure_evidence', 'gps_lat', 'offline_captured_at',
      'subcontractor_qualification_ref', 'subcontractor_qualification_expiry',
      'subcontractor_insurance_ref', 'subcontractor_insurance_expiry',
      'subcontractor_performance_score', 'subcontractor_performance_rating',
      'subcontractor_performance_evaluator_ref', 'subcontractor_performance_date',
    ]));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-CORRECTIVE-WORK-ORDERS' AND register_key = 'corrective_work_orders'`);
    expect(tpl.rowCount).toBe(1);
    const links = await db.query(`SELECT field_code FROM register_links WHERE register_key = 'corrective_work_orders' ORDER BY field_code`);
    expect(links.rows.map((r: { field_code: string }) => r.field_code)).toEqual(expect.arrayContaining([
      'contractor_record_id', 'subcontractor_record_id', 'contract_boq_record_id', 'procurement_record_id', 'invoice_record_id', 'acceptance_record_id',
    ]));
  });

  it('seeds L1/L2 matrix holders (999671 item 65), is a data-reset part, and the summary answers', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'corrective_work_orders' AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(2);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'corrective_work_orders'`);
    expect(part.rowCount).toBe(1);
    const api = await loggedIn(app, await makeAdmin(db));
    const sum = await api.call('get', '/registers/corrective_work_orders/summary');
    expect(sum.status).toBe(200);
    expect(sum.body).toMatchObject({ total: expect.any(Number), open: expect.any(Number), sla_breached: expect.any(Number),
      qualification_expiring: expect.any(Number), insurance_expired: expect.any(Number), performance_evaluated: expect.any(Number) });
    const radar = await db.query(`SELECT value -> 'registers' AS registers FROM settings WHERE key = 'expiry.radar'`);
    expect(radar.rows[0].registers).toMatchObject({
      'corrective_work_orders#subcontractor_qualification_expiry': { field: 'subcontractor_qualification_expiry', lead_days: [30, 14, 7, 1], enabled: true },
      'corrective_work_orders#subcontractor_insurance_expiry': { field: 'subcontractor_insurance_expiry', lead_days: [30, 14, 7, 1], enabled: true },
    });
  });

  it('derives and stores sla_due_date on create and update, and refuses an ungated paid amount', async () => {
    const t = await team(app, db, 'corrective_work_orders', 'corrective_work_orders', 6);
    const rec = await createRec(t, {
      wo_no: 'WO-SLA-1', title: 'Feeder fault', source: 'Inspection', priority: 'High',
      status: 'Reported', reported_date: '2026-12-01',
    });
    expect(rec.data.sla_due_date).toBe('2026-12-02');
    const stored = await db.query(`SELECT data ->> 'sla_due_date' AS due FROM register_records WHERE id = $1`, [rec.id]);
    expect(stored.rows[0].due).toBe('2026-12-02');
    // A partial update re-derives from the merged record (stored reported
    // date + new priority), and a hand-written wrong date is corrected.
    const upd = await patch(t.entry.api, 'corrective_work_orders', rec.id, rec.version, { data: { priority: 'Low' } });
    expect(upd.status).toBe(200);
    expect(upd.body.data.sla_due_date).toBe('2026-12-08');
    const wrong = await patch(t.entry.api, 'corrective_work_orders', rec.id, upd.body.version, { data: { sla_due_date: '2027-01-01' } });
    expect(wrong.status).toBe(200);
    expect(wrong.body.data.sla_due_date).toBe('2026-12-08');
    // Money paid with no claim, contract, PO, ESAR, budget or approved state
    // is refused at the save door and nothing is stored.
    const paid = await patch(t.entry.api, 'corrective_work_orders', rec.id, wrong.body.version, {
      data: { paid_amount: 500, payment_state: 'NotClaimed' },
    });
    expect(paid.status).toBe(422);
    for (const code of ['payment_state_required_for_paid', 'claimed_amount_required', 'contract_required_for_payment',
      'po_required_for_payment', 'esar_required_for_payment', 'budget_amount_required']) {
      expect(JSON.stringify(paid.body)).toContain(code);
    }
    const after = await db.query(`SELECT data ->> 'paid_amount' AS paid FROM register_records WHERE id = $1`, [rec.id]);
    expect(after.rows[0].paid).toBeNull();
  });
});
