/** O&M FAC/costs (999737, PR7): pure rules mirrored from the database doors. */

export const OM_COST_CLASSES = ['CAPEX', 'OPEX'] as const;
export const OM_RETENTION_ACTIONS = ['approve', 'release', 'reject'] as const;
export type OmRetentionStatus = 'requested' | 'approved' | 'released' | 'rejected';

export function retentionNext(
  action: (typeof OM_RETENTION_ACTIONS)[number], status: OmRetentionStatus,
): OmRetentionStatus | null {
  if (action === 'approve' && status === 'requested') return 'approved';
  if (action === 'release' && status === 'approved') return 'released';
  if (action === 'reject' && (status === 'requested' || status === 'approved')) return 'rejected';
  return null;
}

/** Releasable ceiling: retention total x release percent, minus prior releases. */
export function retentionReleasable(
  retentionTotal: number, releasePct: number, alreadyCommitted: number,
): number {
  return Math.round((retentionTotal * releasePct / 100 - alreadyCommitted) * 100) / 100;
}

export interface MaterialQuantities {
  qtyIssued: number; qtyReturned: number; qtyConsumed: number; unitCost: number;
}

/** Financial material reconciliation: variance qty and its money value. */
export function materialVariance(q: MaterialQuantities): { qty: number; value: number } {
  const qty = Math.round((q.qtyIssued - q.qtyReturned - q.qtyConsumed) * 10000) / 10000;
  return { qty, value: Math.round(qty * q.unitCost * 100) / 100 };
}

export function varianceNeedsApproval(varianceQty: number, toleranceQty: number): boolean {
  return Math.abs(varianceQty) > toleranceQty;
}

/** Warranty routing decision, mirroring om_fault_warranty_route. */
export function warrantyRoute(input: {
  openWarrantyClaim: boolean;
  facIssued: boolean;
  dlpRunning: boolean;
  hasContractor: boolean;
}): 'warranty_contractor' | 'om_operations' {
  const warranty = input.openWarrantyClaim || (!input.facIssued && input.dlpRunning);
  return warranty && input.hasContractor ? 'warranty_contractor' : 'om_operations';
}

/** Invoice-approval independence: requester, FAC issuer/creator and approver
 * are three different people; the releaser differs from all of them. */
export function retentionDecideRefusal(input: {
  action: (typeof OM_RETENTION_ACTIONS)[number]; actorId: string;
  requestedBy: string; approvedBy: string | null;
  facIssuedBy: string | null; facCreatedBy: string | null;
}): 'self_approval_forbidden' | null {
  if (input.action === 'reject') return null;
  const barred = [input.requestedBy, input.facIssuedBy, input.facCreatedBy,
    ...(input.action === 'release' ? [input.approvedBy] : [])];
  return barred.includes(input.actorId) ? 'self_approval_forbidden' : null;
}

export const OM_FAC_AI_CAN_EXECUTE = false as const;

/** AUTO-16: ladder levels due at an elapsed percentage of the resolution target. */
export interface EscalationLevel { after_pct: number; to: string; channel?: string }
export function escalationLevelsDue(ladder: EscalationLevel[], elapsedPct: number): number[] {
  return ladder.map((l, i) => (elapsedPct >= l.after_pct ? i + 1 : 0)).filter((x) => x > 0);
}

/** AUTO-16: labour line amount from hours and the configured rate. */
export function labourLineAmount(hours: number, ratePerHour: number): number {
  return Math.round(hours * ratePerHour * 100) / 100;
}

/** AUTO-16: vendor SLA deduction draft amount (never auto-applied). */
export function vendorDeductionDraft(invoiceAmount: number, deductionPct: number): number {
  return Math.round(invoiceAmount * deductionPct) / 100;
}
