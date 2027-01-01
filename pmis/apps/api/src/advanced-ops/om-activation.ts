// FEAT-29: O&M ordered landing rules. Pure mirrors of the SQL doors:
// carriers land in the recorded order, duplicate registers retire, the
// om pack carries every needed key, finance_control switches a real
// finance key, and the alarm flow chains generated ids end to end.

export const LANDING_ORDER = [4466, 4481, 4472, 4463, 4482, 4462, 4476, 3802];
export const RETIRED_DUPLICATES = [977, 3106];
export const OM_PACK_KEYS = [
  'om.handover', 'om.operations', 'om.sla', 'om.dispatch',
  'om.spares', 'om.kpi', 'om.workspace',
];
export const FLOW_KINDS = [
  'alarm', 'ticket', 'dispatch', 'spare_issue', 'closure', 'cost_line',
];

export interface LandingStep { pr: number; order: number; state: string }

export function canLand(steps: LandingStep[], pr: number): boolean {
  const step = steps.find((s) => s.pr === pr);
  if (!step || step.state !== 'pending') return false;
  return !steps.some((s) => s.order < step.order && s.state === 'pending');
}

export function packComplete(keys: string[]): boolean {
  return OM_PACK_KEYS.every((k) => keys.includes(k));
}

export function financeCorrected(keys: string[]): boolean {
  return keys.includes('finance.control')
    && !keys.includes('pmo.project_orchestration');
}

export function flowComplete(kinds: string[]): boolean {
  return FLOW_KINDS.every((k, i) => kinds[i] === k);
}
