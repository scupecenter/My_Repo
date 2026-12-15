import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { credentialWarnings, slaDueDate, workOrderAiDraft, workOrderErrors, workOrderSettings, workOrderSummary, WORK_ORDER_SEED } from '../src/registers/work-orders.rules';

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
  closure_evidence: 'photo-after', actual_end: '2026-12-02',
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
  it('a subcontractor must be explicit: named, tiered, approved, flow-down, main contractor kept', () => {
    const e = workOrderErrors(WORK_ORDER_SEED, { ...closed, subcontractor_record_id: '', subcontract_tier: 9, subcontract_approval_ref: '', flow_down_terms: '', contractor_record_id: '' });
    expect(e).toEqual(expect.arrayContaining(['subcontractor_required', 'subcontract_tier_exceeded', 'subcontract_approval_required', 'flow_down_terms_required', 'main_contractor_required']));
  });
  it('payment stays inside claimed and budget, and needs contract and PO', () => {
    const e = workOrderErrors(WORK_ORDER_SEED, { ...closed, paid_amount: 2000, contract_ref: '', contract_boq_record_id: '', procurement_record_id: '', po_no: '' });
    expect(e).toEqual(expect.arrayContaining(['paid_exceeds_claimed', 'budget_exceeded', 'contract_required_for_payment', 'po_required_for_payment']));
  });
  it('expired subcontractor qualification or insurance blocks active work and warns ahead', () => {
    const active = { ...closed, status: 'Assigned', payment_state: 'NotClaimed', esar_result: 'Pending',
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
    expect(none).toEqual(expect.arrayContaining(['performance_score_required', 'performance_rating_required', 'performance_evaluator_required', 'performance_date_required']));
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

  it('seeds no matrix holder, is a data-reset part, and the summary answers', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'corrective_work_orders' AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(0);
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
});
