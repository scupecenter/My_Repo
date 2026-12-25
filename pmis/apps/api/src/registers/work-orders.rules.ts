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
import { OM_SEED, omSettings, omWorkOrderErrors, type OmSettings } from '../warehouse/om-operations.rules';

export interface WorkOrderSettings {
  enabled: boolean;
  sla_hours: Record<string, number>;
  require_evidence_on_close: boolean;
  require_before_evidence_on_close: boolean;
  require_gps_on_close: boolean;
  require_offline_capture_on_close: boolean;
  require_independent_verifier: boolean;
  require_esar_on_close: boolean;
  subcontractor_requires_approval: boolean;
  max_subcontract_tier: number;
  require_subcontractor_qualification: boolean;
  require_subcontractor_insurance: boolean;
  block_expired_subcontractor_credentials: boolean;
  credential_expiry_warn_days: number;
  require_performance_evaluation_on_close: boolean;
  low_performance_threshold: number;
  payment_requires_esar: boolean;
  budget_overrun_blocks_payment: boolean;
  ai_draft_enabled: boolean;
  /** 999615 O&M PM/CM/EM dispatch/SLA policy (rules.work_orders.om). */
  om: OmSettings;
}

export const WORK_ORDER_SEED: WorkOrderSettings = {
  enabled: true,
  sla_hours: { Critical: 4, High: 24, Medium: 72, Low: 168 },
  require_evidence_on_close: true,
  require_before_evidence_on_close: true,
  require_gps_on_close: true,
  require_offline_capture_on_close: true,
  require_independent_verifier: true,
  require_esar_on_close: true,
  subcontractor_requires_approval: true,
  max_subcontract_tier: 2,
  require_subcontractor_qualification: true,
  require_subcontractor_insurance: true,
  block_expired_subcontractor_credentials: true,
  credential_expiry_warn_days: 30,
  require_performance_evaluation_on_close: true,
  low_performance_threshold: 60,
  payment_requires_esar: true,
  budget_overrun_blocks_payment: true,
  ai_draft_enabled: false,
  om: OM_SEED,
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
  const boundedInt = (k: 'credential_expiry_warn_days' | 'low_performance_threshold', max: number) =>
    typeof o[k] === 'number' && Number.isInteger(o[k]) && (o[k] as number) >= 0 && (o[k] as number) <= max
      ? (o[k] as number) : WORK_ORDER_SEED[k];
  return {
    enabled: bool('enabled'), sla_hours: sla,
    require_evidence_on_close: bool('require_evidence_on_close'),
    require_before_evidence_on_close: bool('require_before_evidence_on_close'),
    require_gps_on_close: bool('require_gps_on_close'),
    require_offline_capture_on_close: bool('require_offline_capture_on_close'),
    require_independent_verifier: bool('require_independent_verifier'),
    require_esar_on_close: bool('require_esar_on_close'),
    subcontractor_requires_approval: bool('subcontractor_requires_approval'),
    max_subcontract_tier: tier,
    require_subcontractor_qualification: bool('require_subcontractor_qualification'),
    require_subcontractor_insurance: bool('require_subcontractor_insurance'),
    block_expired_subcontractor_credentials: bool('block_expired_subcontractor_credentials'),
    credential_expiry_warn_days: boundedInt('credential_expiry_warn_days', 365),
    require_performance_evaluation_on_close: bool('require_performance_evaluation_on_close'),
    low_performance_threshold: boundedInt('low_performance_threshold', 100),
    payment_requires_esar: bool('payment_requires_esar'),
    budget_overrun_blocks_payment: bool('budget_overrun_blocks_payment'),
    ai_draft_enabled: bool('ai_draft_enabled'),
    om: omSettings(rules),
  };
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : text(v) !== '' && Number.isFinite(Number(text(v))) ? Number(text(v)) : null);
const norm = (v: unknown): string => text(v).toLowerCase();
const samePerson = (a: unknown, b: unknown): boolean => text(a) !== '' && norm(a) === norm(b);

const dateOnly = (v: unknown): string => {
  const d = text(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
  const parsed = new Date(`${d}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== d ? '' : d;
};

/** SLA due date (ISO date) from the reported date and the priority policy; null when either is unknown. */
export function slaDueDate(s: WorkOrderSettings, data: Record<string, unknown>): string | null {
  const reported = dateOnly(data.reported_date);
  const priority = text(data.priority);
  const hours = s.sla_hours[priority]
    ?? Object.entries(s.sla_hours).find(([k]) => k.toLowerCase() === priority.toLowerCase())?.[1];
  if (!reported || !hours) return null;
  const d = new Date(`${reported}T00:00:00Z`);
  d.setUTCHours(d.getUTCHours() + hours);
  return d.toISOString().slice(0, 10);
}

/**
 * The record data with `sla_due_date` derived from `reported_date` + the
 * priority `sla_hours` policy, so the stored value the expiry radar reads is
 * always the policy value: an explicit value that already equals the derived
 * date is kept as-is, a stale or hand-written different value is corrected,
 * and when the policy cannot derive a date (unknown priority or reported
 * date) the data is returned unchanged.
 */
export function withSlaDueDate(s: WorkOrderSettings, data: Record<string, unknown>): Record<string, unknown> {
  const due = slaDueDate(s, data);
  return due ? { ...data, sla_due_date: due } : { ...data };
}

function isSlaBreached(data: Record<string, unknown>, today: string): boolean {
  const due = text(data.sla_due_date).slice(0, 10);
  return due !== '' && !['closed', 'cancelled'].includes(norm(data.status)) && today.slice(0, 10) > due;
}

/** An offline capture stamp is an ISO date or date-time that parses to a real moment. */
const isValidCaptureTime = (v: string): boolean =>
  /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(v)
  && dateOnly(v) !== '' && !Number.isNaN(Date.parse(v.replace(' ', 'T')));

const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export interface CredentialWarning {
  kind: 'qualification' | 'insurance'; expiry: string; state: 'expired' | 'expiring'; days_left: number;
}

/**
 * Subcontractor qualification / insurance expiry warnings (ISDP-03). The
 * central expiry radar sends the notices (migration 8102 seeds both date
 * fields); this is the same verdict for the summary and the AI/Ask draft.
 */
export function credentialWarnings(s: WorkOrderSettings, data: Record<string, unknown>, today: string): CredentialWarning[] {
  const out: CredentialWarning[] = [];
  const kinds: [CredentialWarning['kind'], string][] = [
    ['qualification', 'subcontractor_qualification_expiry'],
    ['insurance', 'subcontractor_insurance_expiry'],
  ];
  for (const [kind, field] of kinds) {
    const expiry = dateOnly(data[field]);
    if (!expiry || !dateOnly(today)) continue;
    const days_left = daysBetween(today.slice(0, 10), expiry);
    if (days_left < 0) out.push({ kind, expiry, state: 'expired', days_left });
    else if (days_left <= s.credential_expiry_warn_days) out.push({ kind, expiry, state: 'expiring', days_left });
  }
  return out;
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
export function workOrderErrors(s: WorkOrderSettings, data: Record<string, unknown>, today: string = new Date().toISOString().slice(0, 10)): string[] {
  if (!s.enabled) return [];
  const e: string[] = [];
  const status = norm(data.status);
  const executor = text(data.executor_ref) || text(data.assignee_ref);
  if (['assigned', 'inprogress', 'waitingparts', ...DONE].includes(status) && !executor && !text(data.subcontractor_record_id) && !text(data.contractor_record_id)) {
    e.push('assignee_required');
  }
  if (DONE.includes(status)) {
    if (s.require_evidence_on_close && text(data.closure_evidence).length < 3) e.push('closure_evidence_required');
    if (s.require_before_evidence_on_close && text(data.before_evidence).length < 3) e.push('before_evidence_required');
    if (s.require_gps_on_close && (num(data.gps_lat) === null || num(data.gps_lng) === null)) e.push('gps_required');
    if (s.require_offline_capture_on_close && !text(data.offline_captured_at)) e.push('offline_captured_at_required');
    if (!text(data.actual_end) && !text(data.closed_date)) e.push('actual_end_required');
  }
  const captured = text(data.offline_captured_at);
  if (captured && !isValidCaptureTime(captured)) e.push('offline_captured_at_invalid');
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
    // Qualification / insurance credentials (ISDP-03): named, dated, and an
    // expired credential blocks active work; the expiry radar warns ahead.
    const active = ['reported', 'triaged', 'assigned', 'inprogress', 'waitingparts', 'reopened'].includes(status);
    const credential = (kind: 'qualification' | 'insurance', required: boolean) => {
      const ref = text(data[`subcontractor_${kind}_ref`]);
      const rawExpiry = text(data[`subcontractor_${kind}_expiry`]);
      const expiry = dateOnly(rawExpiry);
      if (required && !ref) e.push(`subcontractor_${kind}_required`);
      if (required && !rawExpiry) e.push(`subcontractor_${kind}_expiry_required`);
      if (rawExpiry && !expiry) e.push(`subcontractor_${kind}_expiry_invalid`);
      if (expiry && s.block_expired_subcontractor_credentials && active && dateOnly(today) && expiry < today.slice(0, 10)) {
        e.push(`subcontractor_${kind}_expired`);
      }
    };
    credential('qualification', s.require_subcontractor_qualification);
    credential('insurance', s.require_subcontractor_insurance);
    // Explicit subcontractor performance evaluation (ISDP-03): a scored,
    // rated evaluation by an evaluator who is not the executor. Any part
    // entered makes the whole evaluation required; closing requires it.
    const score = num(data.subcontractor_performance_score);
    const rating = norm(data.subcontractor_performance_rating);
    const evaluator = text(data.subcontractor_performance_evaluator_ref);
    const evalDateRaw = text(data.subcontractor_performance_date);
    const started = score !== null || rating !== '' || evaluator !== '' || evalDateRaw !== ''
      || text(data.subcontractor_performance_notes) !== '' || text(data.subcontractor_performance_evidence_ref) !== '';
    if ((s.require_performance_evaluation_on_close && CLOSED.includes(status)) || started) {
      if (score === null) e.push('performance_score_required');
      else if (score < 0 || score > 100) e.push('performance_score_invalid');
      if (!rating) e.push('performance_rating_required');
      else if (!['excellent', 'good', 'fair', 'poor'].includes(rating)) e.push('performance_rating_invalid');
      else if (score !== null && score >= 0 && score <= 100) {
        const band = score >= 85 ? 'excellent' : score >= 70 ? 'good' : score >= 50 ? 'fair' : 'poor';
        if (rating !== band) e.push('performance_rating_score_mismatch');
      }
      if (!evaluator) e.push('performance_evaluator_required');
      else if (samePerson(evaluator, executor)) e.push('performance_evaluator_not_independent');
      if (!evalDateRaw) e.push('performance_date_required');
      else if (!dateOnly(evalDateRaw)) e.push('performance_date_invalid');
      if (text(data.subcontractor_performance_notes).length < 3) e.push('performance_notes_required');
      if (!text(data.subcontractor_performance_evidence_ref)) e.push('performance_evidence_required');
    }
  }
  // Contract / PR / PO / budget / payments (ISDP-03). A positive paid amount
  // is money already out of the door, so it can never ride on an unclaimed /
  // missing payment state or on missing paperwork: any paid_amount > 0
  // requires a claimed amount at least as large, a contract, a PO, ESAR
  // acceptance, a budget that covers it, and the Approved or Paid state.
  // The settings below only govern approval before any money moves; they
  // cannot relax the paid-amount gate.
  const claimed = num(data.claimed_amount); const paid = num(data.paid_amount);
  const budget = num(data.budget_amount); const total = num(data.total_cost);
  const payState = norm(data.payment_state);
  const hasPaid = paid !== null && paid > 0;
  if (text(data.paid_amount) !== '' && paid === null) e.push('paid_amount_invalid');
  if (['claimed', 'approved', 'paid'].includes(payState) || hasPaid) {
    if (!text(data.contract_ref) && !text(data.contract_boq_record_id)) e.push('contract_required_for_payment');
    if (!text(data.procurement_record_id) && !text(data.po_no)) e.push('po_required_for_payment');
  }
  if (hasPaid) {
    if (!['approved', 'paid'].includes(payState)) e.push('payment_state_required_for_paid');
    if (claimed === null) e.push('claimed_amount_required');
    if (!ESAR_OK.includes(esar)) e.push('esar_required_for_payment');
    if (budget === null) e.push('budget_amount_required');
    else if (paid > budget) e.push('budget_exceeded');
  } else if (s.payment_requires_esar && ['approved', 'paid'].includes(payState) && !ESAR_OK.includes(esar)) {
    e.push('esar_required_for_payment');
  }
  if (paid !== null && paid < 0) e.push('paid_amount_negative');
  if (claimed !== null && claimed < 0) e.push('claimed_amount_negative');
  if (budget !== null && budget < 0) e.push('budget_amount_negative');
  if (paid !== null && claimed !== null && paid > claimed) e.push('paid_exceeds_claimed');
  if (s.budget_overrun_blocks_payment && budget !== null && ((claimed ?? 0) > budget || (paid ?? 0) > budget || (total ?? 0) > budget)
      && ['approved', 'paid'].includes(payState)) e.push('budget_exceeded');
  const lat = num(data.gps_lat); const lng = num(data.gps_lng);
  if (lat !== null && (lat < -90 || lat > 90)) e.push('gps_lat_invalid');
  if (lng !== null && (lng < -180 || lng > 180)) e.push('gps_lng_invalid');
  e.push(...omWorkOrderErrors(s.om ?? OM_SEED, data));
  return [...new Set(e)];
}

export interface WorkOrderSummary {
  total: number; open: number; closed: number; sla_breached: number;
  by_status: Record<string, number>; by_priority: Record<string, number>; by_executor: Record<string, number>;
  subcontractor: number; esar_accepted: number; esar_pending: number;
  qualification_expiring: number; qualification_expired: number;
  insurance_expiring: number; insurance_expired: number;
  performance_evaluated: number; performance_average_score: number | null; performance_low: number;
  performance_by_rating: Record<string, number>;
  performance_by_subcontractor: { subcontractor_record_id: string; evaluated: number; average_score: number; low: number }[];
  budget: number; claimed: number; paid: number; total_cost: number;
}

/** Dashboard / report figures from live rows only (no hand-written numbers). */
export function workOrderSummary(rows: Record<string, unknown>[], today: string, s: WorkOrderSettings = WORK_ORDER_SEED): WorkOrderSummary {
  const out: WorkOrderSummary = {
    total: rows.length, open: 0, closed: 0, sla_breached: 0,
    by_status: {}, by_priority: {}, by_executor: {},
    subcontractor: 0, esar_accepted: 0, esar_pending: 0,
    qualification_expiring: 0, qualification_expired: 0, insurance_expiring: 0, insurance_expired: 0,
    performance_evaluated: 0, performance_average_score: null, performance_low: 0,
    performance_by_rating: {}, performance_by_subcontractor: [],
    budget: 0, claimed: 0, paid: 0, total_cost: 0,
  };
  let scoreTotal = 0;
  const bySub = new Map<string, { evaluated: number; total: number; low: number }>();
  for (const r of rows) {
    const bump = (m: Record<string, number>, v: unknown) => { const k = text(v) || 'unknown'; m[k] = (m[k] ?? 0) + 1; };
    bump(out.by_status, r.status); bump(out.by_priority, r.priority); bump(out.by_executor, r.executor_type);
    if (CLOSED.includes(norm(r.status)) || norm(r.status) === 'cancelled') out.closed += 1; else out.open += 1;
    if (isSlaBreached(r, today)) out.sla_breached += 1;
    const isSubRow = norm(r.executor_type) === 'subcontractor' || text(r.subcontractor_record_id) !== '';
    if (isSubRow) out.subcontractor += 1;
    if (isSubRow && !CLOSED.includes(norm(r.status)) && norm(r.status) !== 'cancelled') {
      for (const w of credentialWarnings(s, r, today)) {
        if (w.kind === 'qualification' && w.state === 'expiring') out.qualification_expiring += 1;
        if (w.kind === 'qualification' && w.state === 'expired') out.qualification_expired += 1;
        if (w.kind === 'insurance' && w.state === 'expiring') out.insurance_expiring += 1;
        if (w.kind === 'insurance' && w.state === 'expired') out.insurance_expired += 1;
      }
    }
    const score = num(r.subcontractor_performance_score);
    if (isSubRow && score !== null && score >= 0 && score <= 100) {
      out.performance_evaluated += 1;
      scoreTotal += score;
      if (score < s.low_performance_threshold) out.performance_low += 1;
      bump(out.performance_by_rating, r.subcontractor_performance_rating);
      const key = text(r.subcontractor_record_id) || 'unknown';
      const agg = bySub.get(key) ?? { evaluated: 0, total: 0, low: 0 };
      agg.evaluated += 1; agg.total += score;
      if (score < s.low_performance_threshold) agg.low += 1;
      bySub.set(key, agg);
    }
    if (ESAR_OK.includes(norm(r.esar_result))) out.esar_accepted += 1;
    else if (!CLOSED.includes(norm(r.status))) out.esar_pending += 1;
    out.budget += num(r.budget_amount) ?? 0;
    out.claimed += num(r.claimed_amount) ?? 0;
    out.paid += num(r.paid_amount) ?? 0;
    out.total_cost += num(r.total_cost) ?? 0;
  }
  out.performance_average_score = out.performance_evaluated
    ? Math.round((scoreTotal / out.performance_evaluated) * 100) / 100 : null;
  out.performance_by_subcontractor = [...bySub.entries()]
    .map(([subcontractor_record_id, a]) => ({
      subcontractor_record_id, evaluated: a.evaluated,
      average_score: Math.round((a.total / a.evaluated) * 100) / 100, low: a.low,
    }))
    .sort((a, b) => a.subcontractor_record_id.localeCompare(b.subcontractor_record_id));
  return out;
}

/** AI/Ask draft only: a cited summary of one work order. It never closes, verifies, accepts (ESAR), approves or pays. */
export function workOrderAiDraft(s: WorkOrderSettings, data: Record<string, unknown>, today: string): Record<string, unknown> {
  const errors = workOrderErrors(s, data, today);
  return {
    draft: true,
    wo_no: text(data.wo_no), title: text(data.title), status: text(data.status), priority: text(data.priority),
    sla_due_date: text(data.sla_due_date) || slaDueDate(s, data), sla_breached: isSlaBreached(data, today),
    executor_type: text(data.executor_type), esar_result: text(data.esar_result), payment_state: text(data.payment_state),
    subcontractor_record_id: text(data.subcontractor_record_id),
    credential_warnings: credentialWarnings(s, data, today),
    performance: {
      score: num(data.subcontractor_performance_score), rating: text(data.subcontractor_performance_rating),
      evaluator_ref: text(data.subcontractor_performance_evaluator_ref), date: text(data.subcontractor_performance_date),
    },
    blockers: errors,
    next_step: errors.length ? `Resolve: ${errors.join(', ')}` : 'No gate is blocking this work order.',
    note: 'Draft only. AI never closes, verifies, accepts (ESAR), evaluates a subcontractor, approves or pays a work order.',
  };
}
