/**
 * O&M core rules (migration 999742): dual custody + Batch Handover.
 * Pure decisions shared by the service validation and the tests; the
 * database doors re-check every rule under FORCE RLS, so nothing here is
 * the only guard. The site row and sites.project_id never change.
 */
export const OM_DISCIPLINES = ['CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE'] as const;
export type OmDiscipline = (typeof OM_DISCIPLINES)[number];

export const OM_TRIGGERS = ['PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL'] as const;
export type OmTrigger = (typeof OM_TRIGGERS)[number];

export const OM_DECISIONS = ['ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT'] as const;
export type OmDecision = (typeof OM_DECISIONS)[number];

export type CustodyOwner = 'DELIVERY' | 'OM';

export interface CustodyState {
  contract_owner: CustodyOwner;
  operational_custody: CustodyOwner;
}

export const LEGACY_DEFAULT_CUSTODY: CustodyState = {
  contract_owner: 'DELIVERY',
  operational_custody: 'DELIVERY',
};

/**
 * Custody after an accepted item, per trigger. PAC starts DLP: operations
 * move to OM, the contract stays with DELIVERY until FAC. HOTO and the
 * legacy backfill move operations only. FAC moves both axes to OM.
 */
export function custodyAfter(trigger: OmTrigger, current: CustodyState): CustodyState {
  switch (trigger) {
    case 'PAC':
      return { contract_owner: 'DELIVERY', operational_custody: 'OM' };
    case 'FAC':
      return { contract_owner: 'OM', operational_custody: 'OM' };
    case 'HOTO':
    case 'LEGACY_HOTO_BACKFILL':
      return { contract_owner: current.contract_owner, operational_custody: 'OM' };
  }
}

export function outboxEventFor(trigger: OmTrigger): string {
  switch (trigger) {
    case 'PAC':
      return 'pac_approved';
    case 'FAC':
      return 'fac_approved';
    case 'HOTO':
    case 'LEGACY_HOTO_BACKFILL':
      return 'hoto_confirmed';
  }
}

export interface BatchItemDecision {
  decision: OmDecision;
  reject_reason?: string | null;
  open_critical_snags?: number;
}

/** A decision is valid only as ACCEPT / ACCEPT_WITH_SNAGS / REJECT+reason. */
export function decisionError(d: BatchItemDecision): string | null {
  if (!OM_DECISIONS.includes(d.decision)) return 'unknown decision';
  if (d.decision === 'REJECT' && !d.reject_reason?.trim()) return 'reject needs a reason';
  return null;
}

/**
 * Confirm gate for one accepted item: FAC is blocked by open critical
 * snags while the setting requires zero, whatever the decision was.
 */
export function confirmBlocker(
  trigger: OmTrigger,
  item: BatchItemDecision,
  facRequiresZeroCriticalSnags: boolean,
): string | null {
  if (item.decision === 'REJECT') return null;
  if (trigger === 'FAC' && facRequiresZeroCriticalSnags && (item.open_critical_snags ?? 0) > 0) {
    return 'FAC is blocked while critical snags are open';
  }
  return null;
}

/** DLP end date (ISO date) from a PAC date and the configured months. */
export function dlpEndDate(pacIsoDate: string, months: number): string {
  const d = new Date(`${pacIsoDate}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}
