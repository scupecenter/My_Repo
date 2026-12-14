/**
 * PLC Ask draft contract (carrier #3799, the AI/Ask carrier) — the Ask
 * half of PLC-075, PLC-091 and PLC-093.
 *
 * AI/Ask over Project Life Cycle data is proposal/Diff/draft only: the
 * context is built under the requester's own permission, every claim
 * carries a source, a proposed value is never official before an
 * authorized human accepts it, and applying a proposal to an internal
 * draft needs a second, separate action key plus an authorized
 * acknowledgement and permission/version checks. No external execution,
 * no automatic approval, no activation. Pure: no model call, no write —
 * the existing Ask doors execute.
 */

function req(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function nonEmpty(v: string | undefined | null, msg: string): string {
  req(typeof v === 'string' && v.trim().length > 0, msg);
  return (v as string).trim();
}

export interface PlcAskProposal {
  mode: 'proposal_only';
  proposalKey: string;
  claims: Array<{ text: string; sourceRef: string }>;
  diff: Array<{ field: string; from: unknown; to: unknown; source: string; confidence: number }>;
  official: false;
}

/** Build a sourced PLC proposal/Diff under the requester's permission. */
export function buildPlcAskProposal(i: {
  requesterAuthorized: boolean; proposalKey: string;
  claims: Array<{ text: string; sourceRef?: string }>;
  diff: Array<{ field: string; from: unknown; to: unknown; source: string; confidence: number }>;
}): PlcAskProposal {
  req(i.requesterAuthorized, 'Ask context requires requester permission');
  const claims = i.claims.map((c) => ({
    text: nonEmpty(c.text, 'claim text required'),
    sourceRef: nonEmpty(c.sourceRef, 'every AI claim needs a source'),
  }));
  for (const d of i.diff) {
    nonEmpty(d.source, 'every proposed value needs a source');
    req(d.confidence >= 0 && d.confidence <= 1, 'confidence must be within 0..1');
  }
  return {
    mode: 'proposal_only',
    proposalKey: nonEmpty(i.proposalKey, 'proposal key required'),
    claims, diff: i.diff, official: false,
  };
}

/** Apply a proposal to an INTERNAL draft only: second key, authorized
 *  acknowledgement, permission and version checks; compensating rollback;
 *  never external, never an approval, never an activation. */
export function plcAskApplyDecision(i: {
  proposalKey: string; actionKey?: string; authorizedAck?: boolean;
  permissionOk?: boolean; versionOk?: boolean;
  external?: boolean; approve?: boolean; activate?: boolean;
}): { decision: 'proposal_only' | 'apply_internal_draft'; rollback: 'compensating'; official: false } {
  nonEmpty(i.proposalKey, 'proposal key required');
  req(!i.external, 'AI never executes externally');
  req(!i.approve, 'AI never approves');
  req(!i.activate, 'AI never activates');
  if (!i.actionKey) return { decision: 'proposal_only', rollback: 'compensating', official: false };
  req(i.actionKey !== i.proposalKey, 'proposal and action are two separate keys');
  req(Boolean(i.authorizedAck && i.permissionOk && i.versionOk),
    'applying an AI draft needs authorized ack, permission and version checks');
  return { decision: 'apply_internal_draft', rollback: 'compensating', official: false };
}

/**
 * PMI/PRINCE2 report context for Ask (topic 9, Ask side): exception,
 * checkpoint and highlight reports assembled in the Report Center (#4015)
 * and communicated through the notifications unit (#3889) can be asked
 * about here — as a sourced, proposal-only context. The context carries
 * the report dedupe key, its lineage and its decision/tolerance/stage
 * references; a claim without a source, an exception without a decision
 * reference, or a decision reference that does not match the report's own
 * is refused. Ask never issues, approves or re-sends the report.
 */
export interface PmiReportAskContext {
  mode: 'proposal_only';
  official: false;
  template_key: string;
  project_ref: string;
  period: string;
  dedupe_key: string;
  decision_ref: string | null;
  tolerance_ref: string | null;
  stage_ref: string | null;
  claims: Array<{ text: string; sourceRef: string }>;
  lineage: Array<{ report_key: string; as_of: string; definition_version: number }>;
  surface: 'wide' | 'mobile' | 'connect' | 'field';
  suggested_questions: string[];
}

export function buildPmiReportAskContext(i: {
  requesterAuthorized: boolean;
  templateKey: string;
  projectRef: string;
  period: string;
  dedupeKey: string;
  decisionRef?: string | null;
  /** The decision reference the caller claims; must match the report's. */
  claimedDecisionRef?: string | null;
  toleranceRef?: string | null;
  stageRef?: string | null;
  claims: Array<{ text: string; sourceRef?: string }>;
  lineage: Array<{ report_key: string; as_of: string; definition_version: number }>;
  surface?: 'wide' | 'mobile' | 'connect' | 'field';
}): PmiReportAskContext {
  req(i.requesterAuthorized, 'Ask context requires requester permission');
  const template = nonEmpty(i.templateKey, 'template required');
  if (template === 'exception') {
    req(Boolean(i.decisionRef?.trim()), 'an exception report context needs its decision reference');
    req(Boolean(i.toleranceRef?.trim()), 'an exception report context needs its tolerance reference');
  }
  if (template === 'checkpoint' || template === 'end_stage') {
    req(Boolean(i.stageRef?.trim()), 'a checkpoint context needs its stage reference');
  }
  if (i.claimedDecisionRef != null && i.claimedDecisionRef !== (i.decisionRef ?? null)) {
    req(false, 'decision reference does not match the report');
  }
  const claims = i.claims.map((c) => ({
    text: nonEmpty(c.text, 'claim text required'),
    sourceRef: nonEmpty(c.sourceRef, 'every AI claim needs a source'),
  }));
  for (const l of i.lineage) {
    nonEmpty(l.report_key, 'lineage report key required');
    nonEmpty(l.as_of, 'lineage as-of required');
    req(Number.isInteger(l.definition_version) && l.definition_version >= 1,
      'lineage definition version required');
  }
  return {
    mode: 'proposal_only',
    official: false,
    template_key: template,
    project_ref: nonEmpty(i.projectRef, 'project required'),
    period: nonEmpty(i.period, 'period required'),
    dedupe_key: nonEmpty(i.dedupeKey, 'report dedupe key required'),
    decision_ref: i.decisionRef?.trim() || null,
    tolerance_ref: i.toleranceRef?.trim() || null,
    stage_ref: i.stageRef?.trim() || null,
    claims,
    lineage: i.lineage,
    surface: i.surface ?? 'wide',
    suggested_questions: template === 'exception'
      ? ['What breached tolerance, and what decision is asked?', 'What are the options and their impact?']
      : template === 'checkpoint'
        ? ['What was done since the last checkpoint?', 'What is forecast for the next checkpoint?']
        : ['What changed this period?', 'Which decisions are asked?'],
  };
}
