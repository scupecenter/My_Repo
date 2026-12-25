// Project orchestration + payment milestone rules (migration 999697,
// Master decision 585 items 165-166). Pure mirror of the SQL doors:
// project_orchestration_readiness, payment_milestone_validate and
// milestone_weighted_progress. The database enforces; these rules name the
// same missing links for callers and tests. can_execute is hard false:
// AI/Ask proposes, a human approves and executes (HITL).

export interface OrchestrationChecks {
  plcPackage: boolean;
  initiationPlans: Record<string, boolean>;
  wbsNodes: number;
  wbsDictionaryMissing: number;
  stageGates: Record<string, boolean>;
  steering: boolean;
}

export interface OrchestrationSettings {
  enabled: boolean;
  requirePlcPackage: boolean;
  requireInitiationPlans: boolean;
  requireWbs: boolean;
  requireWbsDictionary: boolean;
  requireStageGates: boolean;
  requireSteering: boolean;
}

export const ORCHESTRATION_DEFAULTS: OrchestrationSettings = {
  enabled: false,
  requirePlcPackage: true,
  requireInitiationPlans: true,
  requireWbs: true,
  requireWbsDictionary: true,
  requireStageGates: true,
  requireSteering: true,
};

export function orchestrationMissing(
  checks: OrchestrationChecks,
  settings: OrchestrationSettings = ORCHESTRATION_DEFAULTS,
): string[] {
  const missing: string[] = [];
  if (settings.requirePlcPackage && !checks.plcPackage) missing.push('plc_package');
  if (settings.requireInitiationPlans) {
    for (const [domain, ok] of Object.entries(checks.initiationPlans)) {
      if (!ok) missing.push(`initiation_plan:${domain}`);
    }
  }
  if (settings.requireWbs && checks.wbsNodes === 0) missing.push('wbs');
  if (settings.requireWbs && settings.requireWbsDictionary
      && checks.wbsNodes > 0 && checks.wbsDictionaryMissing > 0) {
    missing.push('wbs_dictionary');
  }
  if (settings.requireStageGates) {
    for (const [gate, ok] of Object.entries(checks.stageGates)) {
      if (!ok) missing.push(`stage_gate:${gate}`);
    }
  }
  if (settings.requireSteering && !checks.steering) missing.push('steering');
  return missing;
}

export interface PaymentMilestoneInput {
  paymentMilestone: boolean;
  poValid: boolean;
  ipcApproved: boolean;
  ipcNamesPo: boolean;
  ipcCoversAmount: boolean;
  approvedBy: string | null;
  createdBy: string;
  requirePo?: boolean;
  requireIpc?: boolean;
  requireApproval?: boolean;
}

export function paymentMilestoneMissing(input: PaymentMilestoneInput): string[] {
  const missing: string[] = [];
  if (!input.paymentMilestone) missing.push('payment_milestone');
  if (input.requirePo !== false && !input.poValid) missing.push('valid_po');
  if (input.requireIpc !== false) {
    if (!input.ipcApproved) missing.push('approved_ipc');
    else if (!input.ipcNamesPo) missing.push('ipc_po_link');
    else if (!input.ipcCoversAmount) missing.push('ipc_amount');
  }
  if (input.requireApproval !== false) {
    if (!input.approvedBy) missing.push('approval');
    else if (input.approvedBy === input.createdBy) missing.push('independent_approval');
  }
  return missing;
}

export interface ComputationalMilestone {
  weight: number;
  computational: boolean;
  countsInWeight: boolean;
  completion: number; // 0..1
}

/** Weighted progress, or null while no computational weight is configured. */
export function weightedProgress(milestones: ComputationalMilestone[]): number | null {
  const usable = milestones.filter(
    (m) => m.computational && m.countsInWeight && m.weight > 0);
  const total = usable.reduce((sum, m) => sum + m.weight, 0);
  if (total <= 0) return null;
  const weighted = usable.reduce((sum, m) => sum + m.weight * m.completion, 0);
  return Math.round((weighted * 1000) / total) / 10;
}

/** Auto-date: the latest of CPM, predecessor and milestone-task dates. */
export function milestoneAutoDate(dates: {
  cpm: string | null;
  predecessor: string | null;
  task: string | null;
}): { date: string | null; source: 'milestone_task' | 'cpm' | 'predecessor' | null } {
  const present = [dates.cpm, dates.predecessor, dates.task]
    .filter((d): d is string => d !== null);
  if (present.length === 0) return { date: null, source: null };
  const date = present.sort().at(-1) as string;
  const source = date === dates.task ? 'milestone_task'
    : date === dates.cpm ? 'cpm' : 'predecessor';
  return { date, source };
}

export const CAN_EXECUTE = false as const;
