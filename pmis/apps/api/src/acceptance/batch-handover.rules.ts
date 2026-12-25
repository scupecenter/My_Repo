/**
 * Batch Handover (O&M 3/8, migration 999733) shared vocabulary. The database
 * doors decide everything; these constants only shape the API surface.
 */
export const HANDOVER_TRIGGERS = ['PAC', 'HOTO', 'FAC', 'LEGACY'] as const;
export type HandoverTrigger = (typeof HANDOVER_TRIGGERS)[number];

export const HANDOVER_DECISIONS = ['ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT'] as const;
export type HandoverDecision = (typeof HANDOVER_DECISIONS)[number];

export const HANDOVER_ITEM_KINDS = ['site', 'spare'] as const;

/** A decision that is not a plain ACCEPT always carries its reason. */
export function decisionNeedsReason(decision: HandoverDecision): boolean {
  return decision !== 'ACCEPT';
}

/** FAC acceptance is the only trigger that moves contract + retention. */
export function triggerMovesContract(trigger: HandoverTrigger): boolean {
  return trigger === 'FAC';
}

/** PAC acceptance is the only trigger that starts the DLP counter. */
export function triggerStartsDlp(trigger: HandoverTrigger): boolean {
  return trigger === 'PAC';
}
