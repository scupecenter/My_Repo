/** O&M workspace (999744, PR8): pure rules mirrored from the database doors. */

export const OM_READINESS_ACTIONS = ['go', 'no_go', 'start_hypercare', 'exit_hypercare'] as const;
export type OmReadinessStatus = 'draft' | 'go' | 'no_go' | 'in_hypercare' | 'exited';
export interface OmChecklistItem { key: string; label: string; passed: boolean }

export function readinessNext(
  action: (typeof OM_READINESS_ACTIONS)[number], status: OmReadinessStatus,
): OmReadinessStatus | null {
  if (action === 'go' && status === 'draft') return 'go';
  if (action === 'no_go' && status === 'draft') return 'no_go';
  if (action === 'start_hypercare' && status === 'go') return 'in_hypercare';
  if (action === 'exit_hypercare' && status === 'in_hypercare') return 'exited';
  return null;
}

/** GO needs a non-empty checklist with every item passing. */
export function checklistGo(checklist: OmChecklistItem[]): boolean {
  return checklist.length > 0 && checklist.every((i) => i.passed === true);
}

export function failingItems(checklist: OmChecklistItem[]): string[] {
  return checklist.filter((i) => i.passed !== true).map((i) => i.key);
}

export const OM_SHARE_KINDS = ['fault', 'metrics_snapshot', 'fac', 'readiness_gate', 'site_hub'] as const;

export function shareDaysValid(days: number, ceiling: number): boolean {
  return Number.isInteger(days) && days >= 1 && days <= ceiling;
}

/** The switcher is a convenience: membership, not the default flag, is scope. */
export function canSwitch(memberProjectIds: string[], target: string): boolean {
  return memberProjectIds.includes(target);
}

export const OM_WORKSPACE_AI_CAN_EXECUTE = false as const;
