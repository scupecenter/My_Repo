/**
 * Project Life Cycle (PLC) change and feasibility rules — carrier
 * #3915.
 *
 * Item-specific rule code for PLC-072 and PLC-073, which had no
 * specific pushed code of their own. #3915 owns change control and
 * closure; PLC (#3916) owns the stage and the project life-cycle
 * copy and consumes this contract, finance/tolerance stays in #3914
 * and WBS/Sequence in #3873. No second change engine and no second
 * baseline writer is introduced here.
 *
 * Pure module: it decides and builds records, it writes nothing. The
 * SQL doors in this carrier enforce the same rules again server-side
 * in the following waves; no migration is added here. AI/Ask is
 * proposal + diff + draft only; no write outside the system in the
 * first release. No completion claim.
 */

function fail(message: string): never {
  throw new Error(`plc change/feasibility: ${message}`);
}
function req(value: string | null | undefined, label: string): string {
  if (!value || !value.trim()) fail(`${label} is required`);
  return value;
}

/* PLC-072: a change request assesses every impact dimension;
 * approval creates a new baseline and keeps the previous one. */
export const PLC_CHANGE_IMPACT_DIMENSIONS = [
  'feasibility', 'scope', 'time', 'cost', 'quality', 'risk',
  'gates', 'milestones', 'wbs', 'sequence', 'contracts',
] as const;
export type PlcChangeImpactDimension = (typeof PLC_CHANGE_IMPACT_DIMENSIONS)[number];
export interface PlcChangeRequest {
  id: string;
  projectId: string;
  title: string;
  reason: string;
  impacts: Partial<Record<PlcChangeImpactDimension, string>>;
  requestedBy: string;
}
export function assertPlcChangeRequest(change: PlcChangeRequest): PlcChangeRequest {
  req(change.id, 'change request id'); req(change.projectId, 'change project id');
  req(change.title, 'change title'); req(change.reason, 'change reason');
  req(change.requestedBy, 'change requester');
  const missing = PLC_CHANGE_IMPACT_DIMENSIONS.filter(
    (dimension) => !change.impacts[dimension]?.trim(),
  );
  if (missing.length) {
    fail(`a change request assesses impact on: ${missing.join(', ')} (PLC-072)`);
  }
  return change;
}
export function approvePlcChange(input: {
  change: PlcChangeRequest;
  approved: boolean;
  approverId: string;
  currentBaselineVersion: number;
  previousBaselineRetained: boolean;
  writesOverPreviousBaseline: boolean;
}): { newBaselineVersion: number; previousBaselineVersion: number } {
  assertPlcChangeRequest(input.change);
  if (!input.approved) fail('a new baseline is created only by an approved change (PLC-072)');
  req(input.approverId, 'change approver');
  if (input.approverId === input.change.requestedBy) {
    fail('the change requester never approves their own change (PLC-072)');
  }
  if (!Number.isInteger(input.currentBaselineVersion) || input.currentBaselineVersion < 1) {
    fail('the current baseline version is a positive version number (PLC-072)');
  }
  if (!input.previousBaselineRetained || input.writesOverPreviousBaseline) {
    fail('approval creates a new baseline and keeps the previous one; nothing writes over it (PLC-072)');
  }
  return {
    newBaselineVersion: input.currentBaselineVersion + 1,
    previousBaselineVersion: input.currentBaselineVersion,
  };
}

/* PLC-073: feasibility is re-reviewed at every mandatory gate —
 * continue, modify or stop — on an updated rationale, never a copy
 * of the rationale the project started with. */
export type PlcFeasibilityVerdict = 'continue' | 'modify' | 'stop';
export interface PlcGateFeasibilityReview {
  gateKey: string;
  gateMandatory: boolean;
  verdict: PlcFeasibilityVerdict;
  updatedRationale: string;
  initialRationale: string;
  reviewedBy: string;
  evidenceRefs: string[];
}
export function assertPlcGateFeasibilityReview(
  review: PlcGateFeasibilityReview,
): PlcGateFeasibilityReview {
  req(review.gateKey, 'gate key'); req(review.reviewedBy, 'feasibility reviewer');
  const updated = req(review.updatedRationale, 'updated feasibility rationale').trim();
  const initial = req(review.initialRationale, 'initial rationale').trim();
  if (!['continue', 'modify', 'stop'].includes(review.verdict)) {
    fail('a gate feasibility review verdict is continue, modify or stop (PLC-073)');
  }
  if (updated === initial) {
    fail('feasibility at a mandatory gate uses an updated rationale, never a copy of the starting rationale (PLC-073)');
  }
  if (!review.evidenceRefs.length) {
    fail('a gate feasibility review cites its current evidence (PLC-073)');
  }
  return review;
}
export function assertPlcMandatoryGateFeasibility(input: {
  gateMandatory: boolean;
  review: PlcGateFeasibilityReview | null;
}): { verdict: PlcFeasibilityVerdict | null; gateMayProceed: boolean } {
  if (!input.gateMandatory) return { verdict: input.review?.verdict ?? null, gateMayProceed: true };
  if (!input.review) {
    fail('feasibility is re-reviewed at every mandatory gate before it proceeds (PLC-073)');
  }
  assertPlcGateFeasibilityReview(input.review);
  return {
    verdict: input.review.verdict,
    gateMayProceed: input.review.verdict !== 'stop',
  };
}
