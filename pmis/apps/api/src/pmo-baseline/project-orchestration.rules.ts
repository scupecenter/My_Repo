// Project orchestration rules (migration 202612310901, folded from duplicate
// #4451 into survivor #4450). Pure mirror of the SQL readiness door:
// project_orchestration_readiness. The database enforces; these rules
// name the same missing links for callers and tests. can_execute is
// hard false: AI/Ask proposes, a human approves and executes (HITL).
// The payment-milestone half of the folded rules lives in
// finance-hub/payment-milestone.rules.ts (survivor #4452).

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


export const CAN_EXECUTE = false as const;
