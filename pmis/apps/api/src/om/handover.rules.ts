/**
 * O&M/ALM PR3 (migration 999722): PAC/DLP/FAC batch handover pure rules.
 * The database doors decide everything; these helpers mirror the closed vocabularies
 * for the API/web shapes and the negative tests. AI is proposal-only here:
 * can_execute stays false, a human decides every item.
 */
export const HANDOVER_TRIGGERS = ['PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL'] as const;
export type HandoverTrigger = (typeof HANDOVER_TRIGGERS)[number];
export const HANDOVER_SCOPES = ['CW', 'TE'] as const;
export type HandoverScope = (typeof HANDOVER_SCOPES)[number];
export const ITEM_DECISIONS = ['ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT'] as const;
export type ItemDecision = (typeof ITEM_DECISIONS)[number];
export const ENTITY_TYPES = ['SITE', 'ASSET', 'SYSTEM', 'DOCUMENT', 'SERIAL', 'SPARE_PART', 'OTHER'] as const;
export const READINESS_KINDS = ['OPERATIONAL_READINESS', 'GO_NO_GO', 'HYPERCARE'] as const;
export const GO_NO_GO_DECISIONS = ['GO', 'CONDITIONAL_GO', 'NO_GO'] as const;
export const DLP_ALERT_DAYS = [60, 30, 7] as const;
/** AUTO-11: PM template priorities (om_pm_templates). */
export const PM_TEMPLATE_PRIORITIES = ['P1', 'P2', 'P3', 'P4'] as const;

/** AI may review a handover and propose; it never executes or finally approves. */
export const OM_HANDOVER_AI = { capability: 'om_handover_review', can_execute: false, approval: 'human' } as const;

export interface DecidedItem { decision: 'PENDING' | ItemDecision; scope: HandoverScope; }

/** Batch outcome from independent item decisions; null while anything is pending. */
export function batchOutcome(items: DecidedItem[]): 'FULL_HANDOVER' | 'PARTIAL_HANDOVER' | 'NO_HANDOVER' | null {
  if (items.length === 0 || items.some((i) => i.decision === 'PENDING')) return null;
  const accepted = items.filter((i) => i.decision === 'ACCEPT' || i.decision === 'ACCEPT_WITH_SNAGS').length;
  if (accepted === items.length) return 'FULL_HANDOVER';
  if (accepted === 0) return 'NO_HANDOVER';
  return 'PARTIAL_HANDOVER';
}

/** Custody moves for accepted items only; a rejected item keeps its custody. */
export function custodyMoves(item: DecidedItem): boolean {
  return item.decision === 'ACCEPT' || item.decision === 'ACCEPT_WITH_SNAGS';
}

/** CW and TE are independent partial handovers: an item never enters the other discipline. */
export function scopeMatches(batchScope: HandoverScope, itemScope: string): boolean {
  return itemScope === batchScope;
}

/** Which DLP thresholds (60/30/7 by default) a remaining-days count has crossed. */
export function dlpThresholdsCrossed(daysLeft: number, thresholds: readonly number[] = DLP_ALERT_DAYS): number[] {
  if (daysLeft < 0) return [];
  return thresholds.filter((t) => daysLeft <= t);
}

/** Readiness score over PASS/FAIL checks; NA checks leave the denominator. */
export function readinessScore(checklist: { state: 'PASS' | 'FAIL' | 'NA' }[]): number {
  const counted = checklist.filter((c) => c.state !== 'NA');
  if (counted.length === 0) return 100;
  return Math.round((10000 * counted.filter((c) => c.state === 'PASS').length) / counted.length) / 100;
}

const SHA256 = /^[0-9a-f]{64}$/;
/** A frozen dossier entry is a label, a link and its lowercase SHA-256 hash. */
export function isFrozenLink(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const e = entry as Record<string, unknown>;
  return typeof e.label === 'string' && e.label.trim() !== ''
    && typeof e.url === 'string' && e.url.trim() !== ''
    && typeof e.sha256 === 'string' && SHA256.test(e.sha256);
}
