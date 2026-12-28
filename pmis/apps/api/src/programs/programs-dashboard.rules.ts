/**
 * Programs part 2 (dashboard / portfolio / steering scope): pure rollup,
 * visibility and escalation rules. Programs are OPTIONAL above projects: a
 * project with no pmo_programme_projects link row runs standalone under
 * its Portfolio, project_id and the registers / Site Hub are untouched,
 * and there is no parallel system, committee or dashboard engine. The
 * program dashboard is a ROLLUP ONLY over the figures the one dashboard
 * engine already computes per project (PortfolioService.rollup); portfolio
 * totals count every project exactly once, from `projects`, never once
 * per program plus once standalone.
 *
 * Core contract consumed from Programs part 1 (#4487, migration 999770):
 * `pmo_programmes` only, the one link `pmo_programme_projects`, scoped
 * roles in `pmo_programme_assignments` (PROGRAM_MANAGER / PROGRAM_DIRECTOR
 * / PROGRAM_SPONSOR / PROGRAM_COORDINATOR) under FORCE RLS. This module
 * defines interface types only; it creates no table and no position.
 */
import {
  mergeAuthorityMatrix, resolveAuthority,
  type AuthorityMatrix, type AuthorityResolution,
} from "../pmo-governance/authority-matrix.rules";

export const PROGRAM_POSITIONS = [
  "PROGRAM_MANAGER", "PROGRAM_DIRECTOR", "PROGRAM_SPONSOR", "PROGRAM_COORDINATOR",
] as const;
export type ProgramPosition = (typeof PROGRAM_POSITIONS)[number];

export interface ProgramRef {
  id: string; code: string; name_en: string; name_ar: string | null;
  status: string;
}

/** One project's figures, as the dashboard engine / pmo-benefits report them. */
export interface ProgramProjectFigure {
  project_id: string;
  program_id: string | null;
  code: string; name_en: string; name_ar: string | null;
  sites: number;
  progress_pct: number | null;
  planned_pct: number | null;
  spi: number | null;
  budget_capex_planned: number | null;
  budget_capex_actual: number | null;
  budget_opex_planned: number | null;
  budget_opex_actual: number | null;
  /** Budget lines with no CapEx/OpEx class: counted in totals, never guessed into a class. */
  budget_unclassified_planned: number | null;
  budget_unclassified_actual: number | null;
  /** Null when the caller holds no view of that register in any region. */
  risks_open: number | null;
  issues_open: number | null;
  /** Null until the O&M custody carriers land: never invented zeros. */
  pac_done: number | null; pac_total: number | null;
  dlp_open: number | null;
  fac_done: number | null; fac_total: number | null;
  /** O&M site readiness when the O&M carriers are present; null = not present. */
  om_sites_ready: number | null;
  om_sites_total: number | null;
  benefits_planned: number | null;
  benefits_realized: number | null;
}

const num = (v: number | null | undefined): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;
const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Site-weighted mean of a nullable figure; null when nothing was measured. */
function weighted(figures: ProgramProjectFigure[], pick: (f: ProgramProjectFigure) => number | null): number | null {
  let sum = 0; let weight = 0;
  for (const f of figures) {
    const v = pick(f);
    if (v === null || !Number.isFinite(v)) continue;
    const w = Math.max(f.sites, 1);
    sum += v * w; weight += w;
  }
  return weight === 0 ? null : round2(sum / weight);
}

export interface ProgramRollup {
  project_count: number;
  sites: number;
  progress_pct: number | null;
  planned_pct: number | null;
  /** Schedule health: site-weighted SPI of the member projects. */
  spi: number | null;
  budget: {
    capex_planned: number; capex_actual: number;
    opex_planned: number; opex_actual: number;
    unclassified_planned: number; unclassified_actual: number;
    planned: number; actual: number; variance: number;
  };
  risks_open: number | null;
  issues_open: number | null;
  acceptance: {
    pac_done: number | null; pac_total: number | null; dlp_open: number | null;
    fac_done: number | null; fac_total: number | null;
  };
  om_readiness: { sites_ready: number; sites_total: number; pct: number | null } | null;
  benefits: {
    planned: number; realized: number; realization_pct: number | null;
    benefit_count?: number; basis?: string;
  };
}

/** Rollup only: aggregates member-project figures, stores nothing. */
export function rollupProgram(figures: ProgramProjectFigure[]): ProgramRollup {
  const seen = new Set<string>();
  const rows = figures.filter((f) => !seen.has(f.project_id) && seen.add(f.project_id));
  const capexPlanned = round2(rows.reduce((s, f) => s + num(f.budget_capex_planned), 0));
  const capexActual = round2(rows.reduce((s, f) => s + num(f.budget_capex_actual), 0));
  const opexPlanned = round2(rows.reduce((s, f) => s + num(f.budget_opex_planned), 0));
  const opexActual = round2(rows.reduce((s, f) => s + num(f.budget_opex_actual), 0));
  const unclassifiedPlanned = round2(rows.reduce((s, f) => s + num(f.budget_unclassified_planned), 0));
  const unclassifiedActual = round2(rows.reduce((s, f) => s + num(f.budget_unclassified_actual), 0));
  const sumOrNull = (pick: (f: ProgramProjectFigure) => number | null): number | null => {
    const measured = rows.filter((f) => pick(f) !== null);
    return measured.length === 0 ? null
      : measured.reduce((s, f) => s + num(pick(f)), 0);
  };
  const omRows = rows.filter((f) => f.om_sites_total !== null);
  const omReady = omRows.reduce((s, f) => s + num(f.om_sites_ready), 0);
  const omTotal = omRows.reduce((s, f) => s + num(f.om_sites_total), 0);
  const benefitsPlanned = round2(rows.reduce((s, f) => s + num(f.benefits_planned), 0));
  const benefitsRealized = round2(rows.reduce((s, f) => s + num(f.benefits_realized), 0));
  return {
    project_count: rows.length,
    sites: rows.reduce((s, f) => s + f.sites, 0),
    progress_pct: weighted(rows, (f) => f.progress_pct),
    planned_pct: weighted(rows, (f) => f.planned_pct),
    spi: weighted(rows, (f) => f.spi),
    budget: {
      capex_planned: capexPlanned, capex_actual: capexActual,
      opex_planned: opexPlanned, opex_actual: opexActual,
      unclassified_planned: unclassifiedPlanned,
      unclassified_actual: unclassifiedActual,
      planned: round2(capexPlanned + opexPlanned + unclassifiedPlanned),
      actual: round2(capexActual + opexActual + unclassifiedActual),
      variance: round2(capexPlanned + opexPlanned + unclassifiedPlanned
        - capexActual - opexActual - unclassifiedActual),
    },
    risks_open: sumOrNull((f) => f.risks_open),
    issues_open: sumOrNull((f) => f.issues_open),
    acceptance: {
      pac_done: sumOrNull((f) => f.pac_done),
      pac_total: sumOrNull((f) => f.pac_total),
      dlp_open: sumOrNull((f) => f.dlp_open),
      fac_done: sumOrNull((f) => f.fac_done),
      fac_total: sumOrNull((f) => f.fac_total),
    },
    om_readiness: omRows.length === 0 ? null : {
      sites_ready: omReady, sites_total: omTotal,
      pct: omTotal === 0 ? null : round2((omReady / omTotal) * 100),
    },
    benefits: {
      planned: benefitsPlanned, realized: benefitsRealized,
      realization_pct: benefitsPlanned === 0 ? null
        : round2((benefitsRealized / benefitsPlanned) * 100),
    },
  };
}

export interface PortfolioProgramView {
  program: ProgramRef;
  projects: ProgramProjectFigure[];
  rollup: ProgramRollup;
}

export interface PortfolioProgramsView {
  programs: PortfolioProgramView[];
  /** Projects with program_id IS NULL, beside the programs. */
  standalone_projects: ProgramProjectFigure[];
  standalone_rollup: ProgramRollup;
  /** Every project counted exactly once, from projects. Zero double count. */
  totals: ProgramRollup;
  counted_project_ids: string[];
}

/**
 * Leadership portfolio view: programs beside standalone projects
 * (program_id IS NULL). Totals are rolled from the deduplicated project
 * list itself, so a project inside a program is never counted again as
 * standalone and program subtotals never add on top of the project total.
 */
export function portfolioProgramsView(
  programs: ProgramRef[], figures: ProgramProjectFigure[],
): PortfolioProgramsView {
  const seen = new Set<string>();
  const rows = figures.filter((f) => !seen.has(f.project_id) && seen.add(f.project_id));
  const known = new Set(programs.map((p) => p.id));
  const views = programs.map((program) => {
    const projects = rows.filter((f) => f.program_id === program.id);
    return { program, projects, rollup: rollupProgram(projects) };
  });
  // A project linked to a programme outside this view is excluded
  // entirely, never relabelled standalone (the service also filters the
  // hidden ids the scope door names; this keeps the rule true alone).
  const counted = rows.filter((f) => f.program_id === null || known.has(f.program_id));
  const standalone = counted.filter((f) => f.program_id === null);
  return {
    programs: views,
    standalone_projects: standalone,
    standalone_rollup: rollupProgram(standalone),
    totals: rollupProgram(counted),
    counted_project_ids: counted.map((f) => f.project_id),
  };
}

/**
 * Position visibility (the database FORCE RLS of part 1 is the enforcement;
 * this mirrors it for the API answer and never widens it):
 * PROGRAM_MANAGER sees only own program, PROGRAM_DIRECTOR sees programs
 * inside the authority-matrix ceiling, PROGRAM_COORDINATOR follows up and
 * reports on assigned programs. No grant here bypasses RLS, custody
 * (#4452), FAC or contract_owner rules.
 */
export interface ProgramAssignment {
  program_id: string;
  position: ProgramPosition;
}

export function visibleProgramIds(
  assignments: ProgramAssignment[],
  authority: AuthorityResolution | null,
): string[] {
  const ids = new Set<string>();
  for (const a of assignments) {
    if (a.position === "PROGRAM_MANAGER" || a.position === "PROGRAM_COORDINATOR"
      || a.position === "PROGRAM_SPONSOR") {
      ids.add(a.program_id);
    } else if (a.position === "PROGRAM_DIRECTOR"
      && (authority === null || authority.route === "pmo" || authority.within_tolerance)) {
      ids.add(a.program_id);
    }
  }
  return [...ids];
}

export function canSeeProgram(
  assignments: ProgramAssignment[], programId: string,
  authority: AuthorityResolution | null = null,
): boolean {
  return visibleProgramIds(assignments, authority).includes(programId);
}

/** Coordinator is follow-up/reporting only; manager/director/sponsor may escalate. */
export function canEscalateProgram(assignments: ProgramAssignment[], programId: string): boolean {
  return assignments.some((a) => a.program_id === programId
    && (a.position === "PROGRAM_MANAGER" || a.position === "PROGRAM_DIRECTOR"
      || a.position === "PROGRAM_SPONSOR"));
}

export const PROGRAM_ESCALATION_KINDS = [
  "cross_project_conflict", "resource_conflict", "budget_conflict",
  "benefits_risk",
] as const;
export type ProgramEscalationKind = (typeof PROGRAM_ESCALATION_KINDS)[number];

/** Steering submission kind each program conflict maps to (12340 kinds). */
const STEERING_KIND: Record<ProgramEscalationKind, string> = {
  cross_project_conflict: "change",
  resource_conflict: "plan",
  budget_conflict: "investment",
  benefits_risk: "risk",
};

export interface ProgramEscalation {
  scope_type: "program";
  program_id: string;
  steering_kind: string;
  authority: AuthorityResolution;
  /** One steering committee only: no second committee, no new committee table. */
  committee_table: "steering_committees";
}

/**
 * Escalation routing: scope_type='program' + program_id into the existing
 * steering_* tables (12340), with the authority matrix (12705) deciding
 * PMO-inside-tolerance versus steering committee. The matrix is read from
 * the one settings key; a stored partial value merges over defaults.
 */
export function programEscalation(
  programId: string, kind: ProgramEscalationKind,
  storedMatrix: Partial<AuthorityMatrix> | null | undefined,
  input: { amount?: number | null; currency?: string | null; schedule_delta_days?: number | null },
): ProgramEscalation {
  const steeringKind = STEERING_KIND[kind];
  return {
    scope_type: "program",
    program_id: programId,
    steering_kind: steeringKind,
    authority: resolveAuthority(mergeAuthorityMatrix(storedMatrix), {
      kind: steeringKind, amount: input.amount ?? null,
      currency: input.currency ?? null,
      schedule_delta_days: input.schedule_delta_days ?? null,
    }),
    committee_table: "steering_committees",
  };
}

/**
 * Unlinking a project from a program clears program_id only. Project data,
 * registers, Site Hub rows and history are never deleted by unlinking.
 */
export function unlinkProject<T extends { project_id: string; program_id: string | null }>(
  project: T,
): T & { data_preserved: true } {
  return { ...project, program_id: null, data_preserved: true as const };
}

/**
 * Shared platform services on program scope: the same central engines,
 * scoped by programme_id under FORCE RLS, zero parallel copies. The
 * service answers with the part 1 core scope door
 * (pmo_programme_scope_json: real project_ids per service); this list is
 * only the service catalogue the descriptor names. AI/Ask stays
 * read-only: can_execute is hard false.
 */
export const PROGRAM_PLATFORM_SERVICES = [
  "notifications", "report_center", "export", "rules", "automation",
  "search", "audit", "documents", "integrations", "connect", "ai_ask",
] as const;

export function programPlatformScope(programId: string) {
  return {
    scope_type: "program" as const,
    programme_id: programId,
    program_id: programId,
    services: PROGRAM_PLATFORM_SERVICES.map((service) => ({
      service, scope: "programme_id" as const, parallel_copy: false as const,
    })),
    ai_ask: { can_execute: false as const, hitl_required: true as const },
  };
}
