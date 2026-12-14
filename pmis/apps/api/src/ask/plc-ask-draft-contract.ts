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
