// O&M pack 7/8 (999737): pure FAC / retention / warranty-routing rules.
// The SQL doors in migration 999737 are authoritative; these mirrors keep
// API validation and tests exact without a second engine.

export interface OmFacRetentionSettings {
  enabled: boolean;
  requireZeroCriticalSnags: boolean;
  autoRouteDlpFaultToContractor: boolean;
  defaultRetentionPct: number;
  costClassRules: { warranty: string; postWarranty: string; capitalReplacement: string };
}

export function omFacRetentionSettings(value: unknown): OmFacRetentionSettings {
  const s = (value ?? {}) as Record<string, unknown>;
  const rules = (s.cost_class_rules ?? {}) as Record<string, unknown>;
  const pct = typeof s.default_retention_pct === 'number' ? s.default_retention_pct : 0;
  return {
    enabled: s.enabled === true,
    requireZeroCriticalSnags: s.require_zero_critical_snags !== false,
    autoRouteDlpFaultToContractor: s.auto_route_dlp_fault_to_contractor !== false,
    defaultRetentionPct: Math.min(100, Math.max(0, pct)),
    costClassRules: {
      warranty: typeof rules.warranty === 'string' ? rules.warranty : 'OPEX',
      postWarranty: typeof rules.post_warranty === 'string' ? rules.post_warranty : 'OPEX',
      capitalReplacement:
        typeof rules.capital_replacement === 'string' ? rules.capital_replacement : 'CAPEX',
    },
  };
}

export function retentionAmount(contractValue: number, retentionPct: number): number {
  if (!Number.isFinite(contractValue) || !Number.isFinite(retentionPct)) return 0;
  const pct = Math.min(100, Math.max(0, retentionPct));
  return Math.round(contractValue * pct) / 100;
}

export interface FacInput {
  enabled: boolean;
  recommendedBy: string | null;
  approvedBy: string | null;
  criticalSnagsOpen: number;
  exceptionRef: string | null;
  requireZeroCriticalSnags: boolean;
}

export function facMissing(input: FacInput): string[] {
  const missing: string[] = [];
  if (!input.enabled) missing.push('disabled');
  if (!input.recommendedBy) missing.push('om_recommendation');
  if (!input.approvedBy) missing.push('delivery_approval');
  if (input.recommendedBy && input.approvedBy && input.recommendedBy === input.approvedBy) {
    missing.push('independent_approval');
  }
  if (
    input.requireZeroCriticalSnags &&
    input.criticalSnagsOpen > 0 &&
    !input.exceptionRef?.trim()
  ) {
    missing.push('zero_critical_snags');
  }
  return missing;
}

export interface WarrantyFaultInput {
  faultDate: string;
  dlpStartDate: string | null;
  dlpEndDate: string | null;
  facDate: string | null;
  capitalReplacement: boolean;
}

export interface WarrantyFaultRoute {
  insideDlp: boolean;
  routeTo: 'EXECUTING_CONTRACTOR' | 'OM';
  owningUnit: 'DELIVERY' | 'OM';
  costClass: string;
  canExecute: false;
}

export function warrantyFaultRoute(
  input: WarrantyFaultInput,
  settings: OmFacRetentionSettings,
): WarrantyFaultRoute {
  const insideDlp = Boolean(
    input.dlpEndDate && input.faultDate <= input.dlpEndDate && !input.facDate,
  );
  return {
    insideDlp,
    routeTo: insideDlp ? 'EXECUTING_CONTRACTOR' : 'OM',
    owningUnit: insideDlp ? 'DELIVERY' : 'OM',
    costClass: input.capitalReplacement
      ? settings.costClassRules.capitalReplacement
      : insideDlp
        ? settings.costClassRules.warranty
        : settings.costClassRules.postWarranty,
    canExecute: false,
  };
}
