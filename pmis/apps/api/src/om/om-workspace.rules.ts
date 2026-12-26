/**
 * O&M workspace (migration 999749, O&M carrier 8/8): pure rules shared by the
 * API doors and the tests. The database doors decide everything again
 * (FORCE RLS, definer-only); these rules only shape and pre-check, so the UX
 * never replaces the database. Disciplines are Grid Power and Optical Fiber
 * only. AI/Ask is hidden from external accounts and can_execute is hard
 * false for everyone.
 */
export const OM_WORKSPACES = ["portfolio", "delivery", "om"] as const;
export type OmWorkspaceKey = (typeof OM_WORKSPACES)[number];

export const OM_WORKSPACE_ROUTES: Record<OmWorkspaceKey, string> = {
  portfolio: "/portfolio",
  delivery: "/dashboard",
  om: "/dashboard?workspace=om",
};

export const OM_STAGES = [
  "IN_EXECUTION",
  "READINESS",
  "PAC",
  "HYPERCARE_DLP",
  "FAULT",
  "CUSTOMER_SITE",
  "FAC",
  "RETENTION",
] as const;
export type OmStage = (typeof OM_STAGES)[number];

export const OM_DISCIPLINES = ["grid_power", "optical_fiber"] as const;
export type OmDiscipline = (typeof OM_DISCIPLINES)[number];

export function nextStage(stage: OmStage): OmStage | null {
  const i = OM_STAGES.indexOf(stage);
  return i >= 0 && i < OM_STAGES.length - 1 ? (OM_STAGES[i + 1] ?? null) : null;
}

export interface OmTransitionPayload {
  discipline?: string;
  spare_status?: string | null;
  spare_ref?: string | null;
  fault_ref?: string | null;
  customer_site_ref?: string | null;
  sub_wo_ref?: string | null;
  evidence_ref?: string | null;
  retention_percent?: number | null;
}

export interface OmGateConfig {
  require_spare_at_pac: boolean;
  require_customer_site_for_fault: boolean;
}

/** Why a step is refused, or null when it may proceed. One step at a time. */
export function transitionRefusal(
  from: OmStage,
  to: OmStage,
  payload: OmTransitionPayload,
  cfg: OmGateConfig,
  currentSpare: string | null = null,
): string | null {
  if (nextStage(from) !== to) return `illegal lifecycle step ${from} -> ${to}`;
  if (payload.discipline !== undefined
      && !(OM_DISCIPLINES as readonly string[]).includes(payload.discipline)) {
    return "discipline must be grid_power or optical_fiber";
  }
  if (to === "PAC" && cfg.require_spare_at_pac) {
    const spare = payload.spare_status ?? currentSpare;
    if (spare !== "available" && spare !== "reserved") {
      return "PAC requires an available or reserved spare";
    }
  }
  if (to === "FAULT" && !payload.fault_ref?.trim()) return "FAULT requires fault_ref";
  if (to === "CUSTOMER_SITE" && cfg.require_customer_site_for_fault
      && (!payload.customer_site_ref?.trim() || !payload.sub_wo_ref?.trim())) {
    return "CUSTOMER_SITE requires customer_site_ref and sub_wo_ref (Sub-WO)";
  }
  if (to === "FAC" && !payload.evidence_ref?.trim()) return "FAC requires evidence_ref";
  if (to === "RETENTION" && payload.retention_percent != null
      && (payload.retention_percent <= 0 || payload.retention_percent > 100)) {
    return "retention_percent must be in (0, 100]";
  }
  return null;
}

export interface FieldCheckin {
  qr_token_ref: string | null;
  latitude: number | null;
  longitude: number | null;
}

export function checkinValid(c: FieldCheckin, qrRequired: boolean): boolean {
  if (qrRequired && !(c.qr_token_ref && c.qr_token_ref.length >= 8)) return false;
  if ((c.latitude === null) !== (c.longitude === null)) return false;
  if (c.latitude !== null && (c.latitude < -90 || c.latitude > 90)) return false;
  if (c.longitude !== null && (c.longitude < -180 || c.longitude > 180)) return false;
  return true;
}

/** Role routing: external/customer -> O&M, steering/PMO -> Portfolio, else Delivery. */
export function defaultWorkspace(input: {
  external: boolean;
  systemAdmin: boolean;
  pmoViewer: boolean;
  sitesViewer: boolean;
  projectMember: boolean;
}): OmWorkspaceKey {
  if (input.external) return "om";
  if (input.systemAdmin || input.pmoViewer) return "portfolio";
  if (input.sitesViewer && !input.projectMember) return "om";
  return "delivery";
}

/** Ask gate: hidden from external accounts, can_execute hard false for all. */
export function askGate(external: boolean): { visible: boolean; can_execute: false } {
  return { visible: !external, can_execute: false };
}

/** om.* settings visibility by permission: admin all, sites viewer flags, external none. */
export function settingsVisibility(input: {
  external: boolean;
  systemAdmin: boolean;
  sitesViewer: boolean;
}): "all" | "flags" | "none" {
  if (input.external) return "none";
  if (input.systemAdmin) return "all";
  return input.sitesViewer ? "flags" : "none";
}

// --- Readiness / sharing / switcher rules (999744, folded from #4479) ---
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
