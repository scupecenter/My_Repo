/**
 * Field work orders (ISDP-02) and subcontractor / ESAR acceptance (ISDP-03),
 * migration 8102, register `corrective_work_orders`. Pure rules, no database:
 * the register engine owns approval (L1 executor entry, L2 independent
 * approval), audit, region scope, Matrix permissions, links, template, nav,
 * expiry/SLA radar and central notifications; these are the one verdicts the
 * save / submit / approve doors enforce on top. Policy is the
 * `rules.work_orders` object of the register definition (Settings > Register
 * rules shows it; lists are Settings > Dropdown lists), so a missing or
 * malformed value is the seed below and no gate silently opens.
 */
export interface WorkOrderSettings {
  enabled: boolean;
  sla_hours: Record<string, number>;
  require_evidence_on_close: boolean;
  require_independent_verifier: boolean;
  require_esar_on_close: boolean;
  subcontractor_requires_approval: boolean;
  max_subcontract_tier: number;
  payment_requires_esar: boolean;
  budget_overrun_blocks_payment: boolean;
  ai_draft_enabled: boolean;
}

export const WORK_ORDER_SEED: WorkOrderSettings = {
  enabled: true,
  sla_hours: { Critical: 4, High: 24, Medium: 72, Low: 168 },
  require_evidence_on_close: true,
  require_independent_verifier: true,
  require_esar_on_close: true,
  subcontractor_requires_approval: true,
  max_subcontract_tier: 2,
  payment_requires_esar: true,
  budget_overrun_blocks_payment: true,
  ai_draft_enabled: false,
};

export function workOrderSettings(rules: unknown): WorkOrderSettings {
  const root = rules && typeof rules === 'object' && !Array.isArray(rules) ? (rules as Record<string, unknown>) : {};
  const o = root.work_orders && typeof root.work_orders === 'object' && !Array.isArray(root.work_orders)
    ? (root.work_orders as Record<string, unknown>) : {};
  const bool = (k: keyof WorkOrderSettings) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : (WORK_ORDER_SEED[k] as boolean));
  const sla: Record<string, number> = { ...WORK_ORDER_SEED.sla_hours };
  if (o.sla_hours && typeof o.sla_hours === 'object' && !Array.isArray(o.sla_hours)) {
    for (const [k, v] of Object.entries(o.sla_hours as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 24 * 365) sla[k] = v;
    }
  }
  const tier = typeof o.max_subcontract_tier === 'number' && Number.isInteger(o.max_subcontract_tier)
    && o.max_subcontract_tier >= 0 && o.max_subcontract_tier <= 5 ? o.max_subcontract_tier : WORK_ORDER_SEED.max_subcontract_tier;
  return {
    enabled: bool('enabled'), sla_hours: sla,
    require_evidence_on_close: bool('require_evidence_on_close'),
    require_independent_verifier: bool('require_independent_verifier'),
    require_esar_on_close: bool('require_esar_on_close'),
    subcontractor_requires_approval: bool('subcontractor_requires_approval'),
    max_subcontract_tier: tier,
    payment_requires_esar: bool('payment_requires_esar'),
    budget_overrun_blocks_payment: bool('budget_overrun_blocks_payment'),
    ai_draft_enabled: bool('ai_draft_enabled'),
  };
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : text(v) !== '' && Number.isFinite(Number(text(v))) ? Number(text(v)) : null);
const norm = (v: unknown): string => text(v).toLowerCase();
const samePerson = (a: unknown, b: unknown): boolean => text(a) !== '' && norm(a) === norm(b);

/** SLA due date (ISO date) from the reported date and the priority policy; null when either is unknown. */
export function slaDueDate(s: WorkOrderSettings, data: Record<string, unknown>): string | null {
  const reported = text(data.reported_date).slice(0, 10);
  const hours = s.sla_hours[text(data.priority)];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reported) || !hours) return null;
  const d = new Date(`${reported}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCHours(d.getUTCHours() + hours);
  return d.toISOString().slice(0, 10);
}

export function isSlaBreached(data: Record<string, unknown>, today: string): boolean {
  const due = text(data.sla_due_date).slice(0, 10);
  return due !== '' && !['closed', 'cancelled'].includes(norm(data.status)) && today.slice(0, 10) > due;
}

const CLOSED = ['closed'];
const DONE = ['resolved', 'verified', 'closed'];
const ESAR_OK = ['accepted', 'conditionallyaccepted'];

/**
 * Every gate of one work order, as stable error codes. Checked on save (so a
 * closed / paid record can never be stored half-gated) and again on submit /
 * approve. Separation of duties: executor, independent verifier and ESAR
 * acceptor are three different people; a subcontractor is explicit (named,
 * tiered, approved, flow-down terms, main contractor kept in the chain);
 * payment needs ESAR acceptance and stays inside budget / claimed amount.
 */
export function workOrderErrors(s: WorkOrderSettings, data: Record<string, unknown>): string[] {
  if (!s.enabled) return [];
  const e: string[] = [];
  const status = norm(data.status);
  const executor = text(data.executor_ref) || text(data.assignee_ref);
  if (['assigned', 'inprogress', 'waitingparts', ...DONE].includes(status) && !executor && !text(data.subcontractor_record_id) && !text(data.contractor_record_id)) {
    e.push('assignee_required');
  }
  if (DONE.includes(status)) {
    if (s.require_evidence_on_close && text(data.closure_evidence).length < 3) e.push('closure_evidence_required');
    if (!text(data.actual_end) && !text(data.closed_date)) e.push('actual_end_required');
  }
  if (['verified', 'closed'].includes(status) || norm(data.verification_result) === 'passed') {
    if (norm(data.verification_result) !== 'passed') e.push('verification_required');
    if (!text(data.verifier_ref)) e.push('verifier_required');
    else if (s.require_independent_verifier && samePerson(data.verifier_ref, executor)) e.push('verifier_not_independent');
  }
  if (norm(data.verification_result) === 'failed' && CLOSED.includes(status)) e.push('verification_failed_cannot_close');
  // ESAR acceptance per work order (ISDP-03)
  const esar = norm(data.esar_result);
  if (ESAR_OK.includes(esar)) {
    if (!text(data.esar_no)) e.push('esar_no_required');
    if (!text(data.esar_date)) e.push('esar_date_required');
    if (!text(data.esar_acceptor_ref)) e.push('esar_acceptor_required');
    else if (samePerson(data.esar_acceptor_ref, executor) || samePerson(data.esar_acceptor_ref, data.verifier_ref)) {
      e.push('esar_acceptor_not_independent');
    }
  }
  if (esar === 'rejected' && CLOSED.includes(status)) e.push('esar_rejected_cannot_close');
  if (s.require_esar_on_close && CLOSED.includes(status) && !ESAR_OK.includes(esar)) e.push('esar_required_on_close');
  // Explicit subcontractor chain (ISDP-03)
  const isSub = norm(data.executor_type) === 'subcontractor' || text(data.subcontractor_record_id) !== '';
  if (isSub) {
    if (!text(data.subcontractor_record_id)) e.push('subcontractor_required');
    if (!text(data.contractor_record_id)) e.push('main_contractor_required');
    if (text(data.subcontractor_record_id) && text(data.subcontractor_record_id) === text(data.contractor_record_id)) {
      e.push('subcontractor_same_as_main');
    }
    const tier = num(data.subcontract_tier);
    if (tier === null || tier < 1) e.push('subcontract_tier_required');
    else if (tier > s.max_subcontract_tier) e.push('subcontract_tier_exceeded');
    if (s.subcontractor_requires_approval && !text(data.subcontract_approval_ref)) e.push('subcontract_approval_required');
    if (!text(data.flow_down_terms)) e.push('flow_down_terms_required');
    if (!text(data.contract_ref) && !text(data.contract_boq_record_id)) e.push('contract_required_for_subcontractor');
  }
  // Contract / PR / PO / budget / payments (ISDP-03)
  const claimed = num(data.claimed_amount); const paid = num(data.paid_amount);
  const budget = num(data.budget_amount); const total = num(data.total_cost);
  const payState = norm(data.payment_state);
  if (['claimed', 'approved', 'paid'].includes(payState)) {
    if (!text(data.contract_ref) && !text(data.contract_boq_record_id)) e.push('contract_required_for_payment');
    if (!text(data.procurement_record_id) && !text(data.po_no)) e.push('po_required_for_payment');
  }
  if (s.payment_requires_esar && ['approved', 'paid'].includes(payState) && !ESAR_OK.includes(esar)) {
    e.push('esar_required_for_payment');
  }
  if (paid !== null && paid < 0) e.push('paid_amount_negative');
  if (paid !== null && claimed !== null && paid > claimed) e.push('paid_exceeds_claimed');
  if (s.budget_overrun_blocks_payment && budget !== null && ((claimed ?? 0) > budget || (paid ?? 0) > budget || (total ?? 0) > budget)
      && ['approved', 'paid'].includes(payState)) e.push('budget_exceeded');
  const lat = num(data.gps_lat); const lng = num(data.gps_lng);
  if (lat !== null && (lat < -90 || lat > 90)) e.push('gps_lat_invalid');
  if (lng !== null && (lng < -180 || lng > 180)) e.push('gps_lng_invalid');
  return [...new Set(e)];
}

export interface WorkOrderSummary {
  total: number; open: number; closed: number; sla_breached: number;
  by_status: Record<string, number>; by_priority: Record<string, number>; by_executor: Record<string, number>;
  subcontractor: number; esar_accepted: number; esar_pending: number;
  budget: number; claimed: number; paid: number; total_cost: number;
}

/** Dashboard / report figures from live rows only (no hand-written numbers). */
export function workOrderSummary(rows: Record<string, unknown>[], today: string): WorkOrderSummary {
  const out: WorkOrderSummary = {
    total: rows.length, open: 0, closed: 0, sla_breached: 0,
    by_status: {}, by_priority: {}, by_executor: {},
    subcontractor: 0, esar_accepted: 0, esar_pending: 0,
    budget: 0, claimed: 0, paid: 0, total_cost: 0,
  };
  for (const r of rows) {
    const bump = (m: Record<string, number>, v: unknown) => { const k = text(v) || 'unknown'; m[k] = (m[k] ?? 0) + 1; };
    bump(out.by_status, r.status); bump(out.by_priority, r.priority); bump(out.by_executor, r.executor_type);
    if (CLOSED.includes(norm(r.status)) || norm(r.status) === 'cancelled') out.closed += 1; else out.open += 1;
    if (isSlaBreached(r, today)) out.sla_breached += 1;
    if (norm(r.executor_type) === 'subcontractor' || text(r.subcontractor_record_id)) out.subcontractor += 1;
    if (ESAR_OK.includes(norm(r.esar_result))) out.esar_accepted += 1;
    else if (!CLOSED.includes(norm(r.status))) out.esar_pending += 1;
    out.budget += num(r.budget_amount) ?? 0;
    out.claimed += num(r.claimed_amount) ?? 0;
    out.paid += num(r.paid_amount) ?? 0;
    out.total_cost += num(r.total_cost) ?? 0;
  }
  return out;
}

/** AI/Ask draft only: a cited summary of one work order. It never closes, verifies, accepts (ESAR), approves or pays. */
export function workOrderAiDraft(s: WorkOrderSettings, data: Record<string, unknown>, today: string): Record<string, unknown> {
  const errors = workOrderErrors(s, data);
  return {
    draft: true,
    wo_no: text(data.wo_no), title: text(data.title), status: text(data.status), priority: text(data.priority),
    sla_due_date: text(data.sla_due_date) || slaDueDate(s, data), sla_breached: isSlaBreached(data, today),
    executor_type: text(data.executor_type), esar_result: text(data.esar_result), payment_state: text(data.payment_state),
    blockers: errors,
    next_step: errors.length ? `Resolve: ${errors.join(', ')}` : 'No gate is blocking this work order.',
    note: 'Draft only. AI never closes, verifies, accepts (ESAR), approves or pays a work order.',
  };
}
