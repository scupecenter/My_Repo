// Payment Milestone linked to contract/PO/IPC (migration 999994): pure rules.
//
// A payment-milestone tranche is an existing Invoices register record carrying
// milestone_code (a workflow milestone/stage code), procurement_record_id (the
// existing PO/order record), an optional contract_id (pmo_contracts) and
// payment_milestone_pct (percent of the order/contract value). An IPC (Interim
// Payment Certificate) is the same record with invoice_kind 'IPC'; there is no
// parallel table, register or engine. The whole link is optional and driven
// from Settings (finance_hub section of ui.features): payment_milestones
// (default OFF: fields are inert, nothing is validated or emitted) and
// payment_milestone_weight_computational (default OFF: the milestone weight
// stays display-only exactly as migration 10030 left it; ON, the weight
// counts computationally in the earned-weight figure of the summary).

export interface PaymentMilestoneSettings {
  enabled: boolean;
  weightComputational: boolean;
}

export function paymentMilestoneSettings(section: unknown): PaymentMilestoneSettings {
  const s = (section ?? {}) as Record<string, unknown>;
  return {
    enabled: s.payment_milestones === true,
    weightComputational: s.payment_milestone_weight_computational === true,
  };
}

export interface PaymentMilestoneLink {
  milestoneCode: string | null;
  procurementRecordId: string | null;
  contractId: string | null;
  pct: number | null;
  isIpc: boolean;
  cancelled: boolean;
}

const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

export function paymentMilestoneLink(data: Record<string, unknown>): PaymentMilestoneLink {
  const rawPct = data.payment_milestone_pct;
  const pct = typeof rawPct === 'number' ? rawPct
    : typeof rawPct === 'string' && rawPct.trim() !== '' && Number.isFinite(Number(rawPct)) ? Number(rawPct)
    : null;
  return {
    milestoneCode: text(data.milestone_code),
    procurementRecordId: text(data.procurement_record_id),
    contractId: text(data.contract_id),
    pct,
    isIpc: data.invoice_kind === 'IPC',
    cancelled: data.invoice_state === 'Cancelled',
  };
}

/** True when the record claims to be a payment-milestone tranche at all. */
export function isPaymentMilestone(link: PaymentMilestoneLink): boolean {
  return link.milestoneCode !== null || link.pct !== null || link.isIpc;
}

export interface LinkError { path: string; code: string; message: string }

/**
 * Shape rules that need no database. Existence of the milestone, the PO and
 * the contract, and the cumulative percent, are checked by the service.
 */
export function paymentMilestoneShapeErrors(link: PaymentMilestoneLink): LinkError[] {
  const errors: LinkError[] = [];
  if (!isPaymentMilestone(link)) return errors;
  if (link.milestoneCode === null) {
    errors.push({ path: '/data/milestone_code', code: 'payment_milestone_required', message: 'A payment milestone (or IPC) names its milestone_code.' });
  }
  if (link.procurementRecordId === null && link.contractId === null) {
    errors.push({ path: '/data/procurement_record_id', code: 'payment_milestone_required', message: 'A payment milestone (or IPC) links to an existing order (procurement_record_id) or contract (contract_id).' });
  }
  if (link.pct === null || !(link.pct > 0) || link.pct > 100) {
    errors.push({ path: '/data/payment_milestone_pct', code: 'payment_milestone_pct', message: 'payment_milestone_pct is a percent above 0 and at most 100.' });
  }
  return errors;
}

/** Cumulative rule: tranches of one milestone on one order never exceed 100%. */
export function cumulativePctError(link: PaymentMilestoneLink, otherPct: number): LinkError | null {
  if (link.pct === null || link.cancelled) return null;
  if (otherPct + link.pct <= 100.000001) return null;
  return {
    path: '/data/payment_milestone_pct',
    code: 'payment_milestone_over_100',
    message: `Payment milestones for this milestone on this order already total ${round3(otherPct)}%; adding ${round3(link.pct)}% exceeds 100%.`,
  };
}

export const round3 = (v: number): number => Math.round(v * 1000) / 1000;

export interface PaymentMilestoneRow {
  milestone_code: string;
  tranches: number;
  ipc_tranches: number;
  total_pct: number;
  approved_pct: number;
  amount: number;
  approved_amount: number;
  milestone_weight_value: number | null;
  /** The milestone weight counted computationally; null while the setting is OFF (display only). */
  computational_weight_pct: number | null;
  /** Earned share of the computational weight: weight x approved/total tranche percent. */
  earned_weight_pct: number | null;
}

export interface TrancheInput {
  milestone_code: string;
  pct: number;
  amount: number;
  approved: boolean;
  is_ipc: boolean;
  weight_value: number | null;
}

export function summarizePaymentMilestones(
  tranches: TrancheInput[],
  settings: PaymentMilestoneSettings,
): PaymentMilestoneRow[] {
  const byMilestone = new Map<string, PaymentMilestoneRow>();
  for (const t of tranches) {
    const row = byMilestone.get(t.milestone_code) ?? {
      milestone_code: t.milestone_code, tranches: 0, ipc_tranches: 0,
      total_pct: 0, approved_pct: 0, amount: 0, approved_amount: 0,
      milestone_weight_value: t.weight_value,
      computational_weight_pct: null, earned_weight_pct: null,
    };
    row.tranches += 1;
    if (t.is_ipc) row.ipc_tranches += 1;
    row.total_pct = round3(row.total_pct + t.pct);
    row.amount = round3(row.amount + t.amount);
    if (t.approved) {
      row.approved_pct = round3(row.approved_pct + t.pct);
      row.approved_amount = round3(row.approved_amount + t.amount);
    }
    if (row.milestone_weight_value === null) row.milestone_weight_value = t.weight_value;
    byMilestone.set(t.milestone_code, row);
  }
  for (const row of byMilestone.values()) {
    if (settings.weightComputational && row.milestone_weight_value !== null) {
      row.computational_weight_pct = row.milestone_weight_value;
      row.earned_weight_pct = row.total_pct > 0
        ? round3(row.milestone_weight_value * (row.approved_pct / row.total_pct))
        : 0;
    }
  }
  return [...byMilestone.values()].sort((a, b) => a.milestone_code.localeCompare(b.milestone_code));
}
