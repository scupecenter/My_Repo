/**
 * Project Life Cycle (PLC) risk/issue rules — carrier #3869.
 *
 * #3869 owns the cross-project risk layer (migrations 9794, 9924):
 * responses, aggregation, exposure trend, appetite and reserve. PLC
 * (#3916) owns the life-cycle template/version and the per-project copy
 * and consumes this contract; there is no second risk register and no
 * second score calculator — the score and band vocabulary come from
 * pmo-risk.rules.ts and the database rule it documents (0780:
 * score = probability x impact, bands low 1-4, medium 5-9,
 * high 10-16, critical 20-25).
 *
 * Binding rules (Instinct notes, 2026-12-14):
 * - a realised risk becomes an Issue with its original link preserved,
 *   and closure is by verification only (PLC-078);
 * - the frozen gate decision package carries its risks, and a
 *   temporary exception is reasoned, scoped, owned and expiring —
 *   never for safety or technical acceptance (PLC-023, PLC-025);
 * - row version, content version, baseline and snapshot stay distinct;
 *   a stale version stops the write instead of overwriting a human
 *   edit (PLC-078);
 * - AI/Ask is proposal + diff + draft only; no write outside the
 *   system in the first release, and no AI door to realise, close,
 *   approve or activate anything.
 *
 * This module is pure: it decides and builds records, it writes
 * nothing. The SQL doors in this carrier enforce the same rules again
 * server-side in the following waves; no migration is added here, so
 * no migration number is claimed or collided with by this slice.
 */
import {
  RISK_BANDS,
  isOpenResponse,
  isOverdueResponse,
  isResponseStrategy,
  type ResponseStatus,
  type ResponseStrategy,
  type RiskBand,
} from './pmo-risk.rules';

function fail(message: string): never {
  throw new Error(`plc risk: ${message}`);
}

function required(value: string | null | undefined, label: string): string {
  if (!value || !value.trim()) fail(`${label} is required`);
  return value;
}

function isoDate(value: string, label: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(value) || Number.isNaN(Date.parse(value))) {
    fail(`${label} must be an ISO date`);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* PLC context: one project, one PLC version, one stage, one package  */
/* ------------------------------------------------------------------ */

export interface PlcRiskContext {
  projectId: string;
  /** The per-project PLC copy version (#3916 owns it; consumed here). */
  plcVersionId: string;
  stageId: string;
  /** WBS package (#3873 owns it), when the risk is package-scoped. */
  wbsPackageId?: string | null;
}

export function assertPlcRiskContext(ctx: PlcRiskContext): PlcRiskContext {
  required(ctx.projectId, 'project id');
  required(ctx.plcVersionId, 'PLC version id — no PLC version, no PLC risk link');
  required(ctx.stageId, 'stage id');
  return ctx;
}

/** A linked record must sit in the same project/stage/package. */
export function assertPlcRiskLinkConsistent(
  risk: PlcRiskContext,
  linked: PlcRiskContext,
): void {
  assertPlcRiskContext(risk);
  assertPlcRiskContext(linked);
  if (risk.projectId !== linked.projectId) {
    fail('linked record belongs to another project; the link is refused');
  }
  if (risk.plcVersionId !== linked.plcVersionId) {
    fail('linked record belongs to another PLC version; re-preview against the current version');
  }
  if (risk.stageId !== linked.stageId) {
    fail('linked record belongs to another stage; stage and package must agree');
  }
  if ((risk.wbsPackageId ?? null) !== (linked.wbsPackageId ?? null)) {
    fail('linked record belongs to another WBS package; stage and package must agree');
  }
}

/* ------------------------------------------------------------------ */
/* Score and band: the one vocabulary from pmo-risk.rules.ts / 0780   */
/* ------------------------------------------------------------------ */

export function plcRiskScore(probability: number, impact: number): number {
  for (const [label, value] of [
    ['probability', probability],
    ['impact', impact],
  ] as const) {
    if (!Number.isInteger(value) || value < 1 || value > 5) {
      fail(`${label} must be an integer from 1 to 5`);
    }
  }
  return probability * impact;
}

export function plcRiskBand(probability: number, impact: number): RiskBand {
  const score = plcRiskScore(probability, impact);
  if (score <= 4) return 'low';
  if (score <= 9) return 'medium';
  if (score <= 16) return 'high';
  return 'critical';
}

export function plcBandRank(band: RiskBand): number {
  const rank = (RISK_BANDS as readonly string[]).indexOf(band);
  if (rank < 0) fail(`unknown risk band ${band}`);
  return rank;
}

/* ------------------------------------------------------------------ */
/* Response plan completeness (owner, strategy, due date)             */
/* ------------------------------------------------------------------ */

export interface PlcRiskResponse {
  strategy: ResponseStrategy;
  status: ResponseStatus;
  ownerId: string;
  dueDate: string;
}

export function assertPlcRiskResponsePlan(
  band: RiskBand,
  responses: readonly PlcRiskResponse[],
): void {
  // A cancelled response is not a plan: a high/critical risk whose only
  // responses were cancelled still has no response plan.
  const plan = responses.filter((r) => r.status !== 'cancelled');
  if (plcBandRank(band) >= plcBandRank('high') && plan.length === 0) {
    fail(
      `a ${band} risk needs at least one response with an owner and a due date; cancelled responses do not count as a plan`,
    );
  }
  for (const response of responses) {
    if (!isResponseStrategy(response.strategy)) {
      fail(`unknown response strategy ${String(response.strategy)}`);
    }
    required(response.ownerId, 'response owner — no risk response without an owner');
    isoDate(response.dueDate, 'response due date');
  }
}

export function plcOverdueResponses(
  responses: readonly PlcRiskResponse[],
  todayIso: string,
): PlcRiskResponse[] {
  isoDate(todayIso, 'today');
  return responses.filter((r) => isOverdueResponse(r.status, r.dueDate, todayIso));
}

/* ------------------------------------------------------------------ */
/* PLC-078: a realised risk becomes an Issue, original link kept      */
/* ------------------------------------------------------------------ */

export interface PlcRiskRecord extends PlcRiskContext {
  riskId: string;
  title: string;
  probability: number;
  impact: number;
  status: 'open' | 'realised' | 'closed';
  ownerId: string;
  /** Optimistic-lock row version; distinct from content version. */
  rowVersion: number;
  contentVersion: number;
  /** Issue created by an earlier realisation, when one exists. */
  realisedIssueId?: string | null;
}

export interface PlcIssueFromRisk {
  issueId: string;
  /** The original risk link; never dropped, never rewritten. */
  originRiskId: string;
  projectId: string;
  plcVersionId: string;
  stageId: string;
  wbsPackageId: string | null;
  title: string;
  status: 'open';
  ownerId: string;
  dueDate: string;
  realisedAt: string;
  evidenceRef: string;
  /** Deterministic: a retried realisation creates the issue once. */
  idempotencyKey: string;
  riskStatusAfter: 'realised';
}

export interface PlcRealiseRiskInput {
  risk: PlcRiskRecord;
  issueId: string;
  ownerId: string;
  dueDate: string;
  realisedAt: string;
  /** Evidence that the risk actually happened; a claim is not enough. */
  evidenceRef: string;
  actorId: string;
  /** Permission is checked current at apply time, not from a snapshot. */
  actorCurrentlyAuthorised: boolean;
  /** The row version the actor previewed; stale stops the write. */
  expectedRowVersion: number;
}

export function plcRealiseRiskKey(risk: PlcRiskRecord): string {
  return `plc-risk-realise:${risk.riskId}:v${risk.contentVersion}`;
}

export function realisePlcRisk(input: PlcRealiseRiskInput): PlcIssueFromRisk {
  const { risk } = input;
  assertPlcRiskContext(risk);
  required(risk.riskId, 'risk id');
  required(risk.title, 'risk title');
  required(risk.ownerId, 'risk owner — no project or stage without an owner');
  plcRiskScore(risk.probability, risk.impact);
  if (!input.actorCurrentlyAuthorised) {
    fail('permission was withdrawn or never held; realisation is refused with no write');
  }
  required(input.actorId, 'actor id');
  required(input.evidenceRef, 'realisation evidence');
  isoDate(input.realisedAt, 'realised date');
  isoDate(input.dueDate, 'issue due date');
  if (input.dueDate < input.realisedAt.slice(0, 10)) {
    fail('issue due date is before the realisation date');
  }
  required(input.ownerId, 'issue owner');
  if (input.expectedRowVersion !== risk.rowVersion) {
    fail(
      'stale row version: the risk changed after preview; re-preview instead of overwriting a human edit',
    );
  }
  if (risk.status === 'closed') {
    fail('a closed risk cannot be realised; reopen it by decision first');
  }
  if (risk.status === 'realised' || risk.realisedIssueId) {
    fail(
      `risk already realised as issue ${risk.realisedIssueId ?? 'unknown'}; the original link is kept and no second issue is created`,
    );
  }
  return {
    issueId: required(input.issueId, 'issue id'),
    originRiskId: risk.riskId,
    projectId: risk.projectId,
    plcVersionId: risk.plcVersionId,
    stageId: risk.stageId,
    wbsPackageId: risk.wbsPackageId ?? null,
    title: risk.title,
    status: 'open',
    ownerId: input.ownerId,
    dueDate: input.dueDate,
    realisedAt: input.realisedAt,
    evidenceRef: input.evidenceRef,
    idempotencyKey: plcRealiseRiskKey(risk),
    riskStatusAfter: 'realised',
  };
}

/* ------------------------------------------------------------------ */
/* PLC-078: closure by verification only                              */
/* ------------------------------------------------------------------ */

export interface PlcIssueClosure {
  issueId: string;
  originRiskId: string;
  statusAfter: 'closed';
  resolvedBy: string;
  verifiedBy: string;
  verifiedAt: string;
  verificationEvidenceRef: string;
  residualBand: RiskBand;
  /** Residual risk stays visible after closure; it is not erased. */
  residualRiskVisible: true;
}

export interface PlcCloseIssueInput {
  issue: Omit<PlcIssueFromRisk, 'status'> & { status: 'open' | 'resolved' | 'closed' };
  resolvedBy: string;
  resolvedAt: string;
  verifiedBy: string;
  verifiedAt: string;
  verificationEvidenceRef: string;
  /** Reassessed after resolution; closure without it refuses. */
  residualProbability: number;
  residualImpact: number;
  actorCurrentlyAuthorised: boolean;
}

export function closePlcIssueByVerification(input: PlcCloseIssueInput): PlcIssueClosure {
  if (!input.actorCurrentlyAuthorised) {
    fail('permission was withdrawn or never held; closure is refused with no write');
  }
  if (input.issue.status === 'closed') fail('issue is already closed');
  if (input.issue.status !== 'resolved') {
    fail('an open issue cannot be closed; resolve it, then verify the resolution');
  }
  required(input.resolvedBy, 'resolver');
  required(input.verifiedBy, 'verifier — closure is by verification only');
  required(input.verificationEvidenceRef, 'verification evidence');
  isoDate(input.resolvedAt, 'resolved date');
  isoDate(input.verifiedAt, 'verified date');
  if (input.verifiedAt < input.resolvedAt) {
    fail('verification predates the resolution it claims to verify');
  }
  if (input.verifiedBy === input.resolvedBy) {
    fail('the resolver cannot verify their own resolution; creator, resolver and verifier stay separate');
  }
  if (input.verifiedBy === input.issue.ownerId && input.resolvedBy === input.issue.ownerId) {
    fail('the issue owner cannot be both resolver and verifier');
  }
  const residualBand = plcRiskBand(input.residualProbability, input.residualImpact);
  if (residualBand === 'critical') {
    fail('residual risk is still critical; the issue stays open and escalates instead of closing');
  }
  return {
    issueId: input.issue.issueId,
    originRiskId: input.issue.originRiskId,
    statusAfter: 'closed',
    resolvedBy: input.resolvedBy,
    verifiedBy: input.verifiedBy,
    verifiedAt: input.verifiedAt,
    verificationEvidenceRef: input.verificationEvidenceRef,
    residualBand,
    residualRiskVisible: true,
  };
}

/* ------------------------------------------------------------------ */
/* PLC-023/025: risks in the frozen gate package; exceptions expire   */
/* ------------------------------------------------------------------ */

export interface PlcGateRiskException {
  riskId: string;
  reason: string;
  scope: string;
  ownerId: string;
  expiresAt: string;
  /** Safety and technical acceptance can never be excepted. */
  category: 'schedule' | 'cost' | 'scope' | 'quality' | 'safety' | 'technical_acceptance';
}

export interface PlcGateRiskVerdict {
  /** True only when no open critical/high risk and no overdue response blocks the gate. */
  gateMayProceed: boolean;
  blockingRiskIds: string[];
  exceptedRiskIds: string[];
  overdueResponseRiskIds: string[];
  reasons: string[];
}

export function assessPlcGateRisks(input: {
  risks: readonly (PlcRiskRecord & { responses: readonly PlcRiskResponse[] })[];
  exceptions?: readonly PlcGateRiskException[];
  todayIso: string;
}): PlcGateRiskVerdict {
  isoDate(input.todayIso, 'today');
  const exceptions = new Map<string, PlcGateRiskException>();
  for (const exception of input.exceptions ?? []) {
    required(exception.reason, 'exception reason');
    required(exception.scope, 'exception scope');
    required(exception.ownerId, 'exception owner');
    isoDate(exception.expiresAt, 'exception expiry');
    if (exception.category === 'safety' || exception.category === 'technical_acceptance') {
      fail('no exception for safety or technical acceptance, ever');
    }
    if (exception.expiresAt < input.todayIso) {
      fail(`exception for risk ${exception.riskId} has expired; an expired exception blocks again`);
    }
    exceptions.set(exception.riskId, exception);
  }

  const blocking: string[] = [];
  const excepted: string[] = [];
  const overdue: string[] = [];
  const reasons: string[] = [];
  for (const risk of input.risks) {
    if (risk.status === 'closed') continue;
    const band = plcRiskBand(risk.probability, risk.impact);
    assertPlcRiskResponsePlan(band, risk.responses);
    const openResponses = risk.responses.filter((r) => isOpenResponse(r.status));
    const hasOverdue = plcOverdueResponses(openResponses, input.todayIso).length > 0;
    if (hasOverdue) {
      // An overdue response blocks the gate itself, at any band; a gate
      // exception for the risk does not waive the overdue response.
      overdue.push(risk.riskId);
      blocking.push(risk.riskId);
      reasons.push(
        `risk ${risk.riskId} has an overdue response; the gate is blocked until it is completed or re-planned`,
      );
      continue;
    }
    if (plcBandRank(band) < plcBandRank('high')) continue;
    if (exceptions.has(risk.riskId)) {
      excepted.push(risk.riskId);
      reasons.push(
        `risk ${risk.riskId} (${band}) proceeds only under a reasoned, scoped, expiring exception`,
      );
    } else {
      blocking.push(risk.riskId);
      reasons.push(`open ${band} risk ${risk.riskId} blocks the gate until treated or excepted`);
    }
  }
  return {
    gateMayProceed: blocking.length === 0,
    blockingRiskIds: blocking,
    exceptedRiskIds: excepted,
    overdueResponseRiskIds: overdue,
    reasons,
  };
}

/* ------------------------------------------------------------------ */
/* AI/Ask: proposal + diff + draft only, no write door                */
/* ------------------------------------------------------------------ */

export const PLC_RISK_AI_FORBIDDEN_ACTIONS = [
  'realise',
  'close',
  'approve',
  'activate',
  'send',
  'delete',
  'grant_permission',
  'external_write',
] as const;

export interface PlcRiskAiProposal {
  kind: 'proposal';
  /** Always a draft for a human; applying it is a human door. */
  draftOnly: true;
  context: PlcRiskContext;
  proposedTitle: string;
  proposedProbability: number;
  proposedImpact: number;
  proposedBand: RiskBand;
  /** Every claim carries its source, or is labelled inference. */
  sources: string[];
}

export function buildPlcRiskAiProposal(input: {
  context: PlcRiskContext;
  title: string;
  probability: number;
  impact: number;
  sources: readonly string[];
  requestedAction?: string;
}): PlcRiskAiProposal {
  if (
    input.requestedAction &&
    (PLC_RISK_AI_FORBIDDEN_ACTIONS as readonly string[]).includes(input.requestedAction)
  ) {
    fail(`AI/Ask has no ${input.requestedAction} door; it proposes a draft and a human decides`);
  }
  assertPlcRiskContext(input.context);
  return {
    kind: 'proposal',
    draftOnly: true,
    context: input.context,
    proposedTitle: required(input.title, 'proposed risk title'),
    proposedProbability: input.probability,
    proposedImpact: input.impact,
    proposedBand: plcRiskBand(input.probability, input.impact),
    sources:
      input.sources.length > 0 ? [...input.sources] : ['inference without a source — labelled as such'],
  };
}

/* ------------------------------------------------------------------ */
/* Register binding: one PLC link, one Risks register record          */
/* ------------------------------------------------------------------ */

export interface PlcRiskRegisterBindingInput {
  risk: PlcRiskRecord;
  /** Entity already bound on the link, when any. */
  boundRegisterEntityId?: string | null;
  registerEntityId: string;
  registerRecordId: string;
  /** Register record is the current, not voided Risks version. */
  registerIsCurrentRisks: boolean;
  /** Register record sits inside the caller's current risks regions. */
  registerInCallerRegions: boolean;
  /** Rated register probability/impact, when the record carries them. */
  registerProbability?: number | null;
  registerImpact?: number | null;
  /** Another PLC link already binds this register entity. */
  boundToAnotherLink: boolean;
  actorCurrentlyAuthorised: boolean;
  expectedRowVersion: number;
}

export interface PlcRiskRegisterBinding {
  riskId: string;
  registerEntityId: string;
  registerRecordId: string;
  alreadyBound: boolean;
  idempotencyKey: string;
}

/**
 * Bind a PLC risk link to the one Risks register record it
 * contextualises (PLC-078). The register stays the one risk record
 * and its score is never recomputed: a rated record that disagrees
 * with the link refuses. Binding is immutable — the same entity
 * again is an idempotent no-op, a different one refuses — and a
 * realised or closed link is never rebound.
 */
export function bindPlcRiskToRegister(
  input: PlcRiskRegisterBindingInput,
): PlcRiskRegisterBinding {
  const { risk } = input;
  assertPlcRiskContext(risk);
  required(input.registerEntityId, 'register entity id');
  required(input.registerRecordId, 'register record id');
  if (!input.actorCurrentlyAuthorised) {
    fail('current permission is required at apply time; withdrawn permission refuses with no write');
  }
  if (!input.registerIsCurrentRisks || !input.registerInCallerRegions) {
    fail('only the current, not voided Risks register record inside your current risks regions can bind');
  }
  const key = `plc-risk-register-bind:${risk.riskId}:${input.registerEntityId}`;
  if (input.boundRegisterEntityId) {
    if (input.boundRegisterEntityId === input.registerEntityId) {
      return { riskId: risk.riskId, registerEntityId: input.registerEntityId,
        registerRecordId: input.registerRecordId, alreadyBound: true, idempotencyKey: key };
    }
    fail('already bound to another Risks register record; the original binding is kept');
  }
  if (risk.status !== 'open') {
    fail('a realised or closed PLC risk link is not rebound; its origin stays as recorded');
  }
  if (input.expectedRowVersion !== risk.rowVersion) {
    fail('stale row version; re-preview against the current link before binding');
  }
  if (input.boundToAnotherLink) {
    fail('that Risks register record is already bound to another PLC risk link');
  }
  if (input.registerProbability != null && input.registerImpact != null &&
      (input.registerProbability !== risk.probability || input.registerImpact !== risk.impact)) {
    fail('register probability/impact disagree with this PLC link; align them so the risk never carries two scores');
  }
  return { riskId: risk.riskId, registerEntityId: input.registerEntityId,
    registerRecordId: input.registerRecordId, alreadyBound: false, idempotencyKey: key };
}
