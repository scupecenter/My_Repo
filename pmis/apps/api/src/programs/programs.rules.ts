/**
 * Programs core rules (Master item 189, decision 605, migration 202612311200).
 *
 * Programs are an OPTIONAL grouping/oversight layer over projects: a project
 * works under its Portfolio with no program, and joining a program grants
 * nothing else (no FORCE RLS bypass, no hold release, no FAC close, no
 * contract_owner change). The entity already existed as pmo_programmes
 * (9690); this module completes the missing core beside portfolios,
 * portfolio-insight and pmo-benefits without a parallel table or engine.
 */

export const PROGRAM_STATUSES = ['DRAFT', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CLOSED'] as const;
export type ProgramStatus = (typeof PROGRAM_STATUSES)[number];

export const PROGRAM_ROLES = ['PROGRAM_MANAGER', 'PROGRAM_DIRECTOR', 'PROGRAM_COORDINATOR'] as const;
export type ProgramRole = (typeof PROGRAM_ROLES)[number];

/** What each position may do inside its assigned program scope, and nothing more. */
export const PROGRAM_ROLE_POWERS: Record<ProgramRole, readonly string[]> = {
  PROGRAM_MANAGER: [
    'manage_assigned_programs',
    'attach_detach_projects_within_permission',
    'program_dashboard_and_reports',
    'target_benefits_pmo_benefits',
    'steering_escalation',
  ],
  // The director is the sponsor: oversight/approval inside the
  // governance.authority_matrix ceiling (12705); beyond it, steering decides.
  PROGRAM_DIRECTOR: ['oversight', 'approve_within_authority_matrix'],
  PROGRAM_COORDINATOR: ['follow_up', 'reports', 'coordination'],
};

/** Joining a program never grants any of these; each keeps its own formal permission. */
export const PROGRAM_NEVER_GRANTS = [
  'force_rls_bypass',
  'hold_release',
  'fac_close',
  'contract_owner_change',
  'custody_transfer',
  'site_hub_change',
] as const;

export function programGrants(power: string): boolean {
  if ((PROGRAM_NEVER_GRANTS as readonly string[]).includes(power)) return false;
  return PROGRAM_ROLES.some((r) => PROGRAM_ROLE_POWERS[r].includes(power));
}

export interface PortfolioProjectRow {
  project_id: string;
  program_id: string | null;
  /** Any financial amount carried by the project row itself. */
  amount?: number | null;
}

export interface PortfolioProgramTotals {
  project_count: number;
  projects_in_programs: number;
  projects_standalone: number;
  program_count: number;
  /** Sum over projects counted exactly once. Programs add no amount. */
  total_amount: number;
  double_count: number;
  counting_rule: 'projects_once_never_programs_plus_projects';
}

/**
 * Portfolio totals aggregate projects exactly once. A program is a grouping
 * view over its projects, never an extra row in the sum, so a project inside
 * a program and a standalone project each count once and double_count is 0
 * by construction (the SQL twin is portfolio_program_rollup, 202612311200).
 */
export function portfolioProgramTotals(rows: readonly PortfolioProjectRow[]): PortfolioProgramTotals {
  const byProject = new Map<string, PortfolioProjectRow>();
  for (const r of rows) if (!byProject.has(r.project_id)) byProject.set(r.project_id, r);
  const projects = [...byProject.values()];
  const inPrograms = projects.filter((p) => p.program_id !== null).length;
  const standalone = projects.length - inPrograms;
  return {
    project_count: projects.length,
    projects_in_programs: inPrograms,
    projects_standalone: standalone,
    program_count: new Set(projects.map((p) => p.program_id).filter((x) => x !== null)).size,
    total_amount: projects.reduce((s, p) => s + (p.amount ?? 0), 0),
    double_count: inPrograms + standalone - projects.length,
    counting_rule: 'projects_once_never_programs_plus_projects',
  };
}

/** The shared platform services that scope by program_id, with no parallel copy. */
export const PROGRAM_SCOPED_SERVICES = [
  'notifications',
  'reports',
  'export',
  'rules',
  'automation',
  'search',
  'audit',
  'documents',
  'integrations',
  'connect',
] as const;

/** AI/Ask over a program is read-and-propose only, with mandatory human approval. */
export const PROGRAM_AI = { can_execute: false, hitl_required: true } as const;

export interface AuthorityRow {
  kind: string;
  max_amount: number | null;
  always_committee?: boolean;
}

/** The authority_matrix ceiling (12705) as a pure check; SQL reads the stored setting. */
export function authorityCheck(
  rows: readonly AuthorityRow[],
  enabled: boolean,
  kind: string,
  amount: number | null,
): { within_ceiling: boolean; steering_required: boolean; ceiling: number | null } {
  if (!enabled) return { within_ceiling: true, steering_required: false, ceiling: null };
  const row = rows.find((r) => r.kind === kind);
  const ceiling = row?.max_amount ?? null;
  const over = ceiling !== null && amount !== null && amount > ceiling;
  return {
    within_ceiling: !over,
    steering_required: over || row?.always_committee === true,
    ceiling,
  };
}
