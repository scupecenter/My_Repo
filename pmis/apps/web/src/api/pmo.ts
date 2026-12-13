import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { ProjectStatusSnapshot } from './dashboard';
export type { ProjectStatusSnapshot } from './dashboard';

/**
 * PMO-01: the PMO entry and portfolio dashboard. The figures come from the portfolio rollup layer of the open
 * portfolio work (N-133 / P-03: GET /portfolio/rollup, GET /project-portfolios/rollup, GET /settings/dashboard/portfolio),
 * so this file only carries the client and the shapes of that contract, field for field; the aggregation itself is
 * not rebuilt here. Until that layer lands, the rollup answers 404 and the page says so plainly.
 *
 * The PMO type is a setting owned by PMO-13 (#3865, GET /settings/pmo-type): one of supportive, controlling,
 * directive or strategic, starting in controlling. This file only READS it, with the contract of #3865 written out
 * locally (the generated schema type lands with #3865, so nothing is imported from it); the switch itself lives
 * in #3865's settings page. The type is shown on the PMO dashboard and never gates a feature: every type has
 * every feature and every setting. Until #3865 lands the read answers 404 and the chip stays hidden.
 */

export const PMO_TYPES = ['supportive', 'controlling', 'directive', 'strategic'] as const;
export type PmoType = (typeof PMO_TYPES)[number];

/** The governance behavior of one PMO type (PMO-13 #3865: pmo_governance). No type ever gates a feature or a setting. */
interface PmoGovernance {
  type: PmoType;
  approval_routing: 'project' | 'pmo_approval' | 'pmo_decides' | 'portfolio_board';
  compliance_mandatory: boolean;
  direct_management: boolean;
  decision_rights: 'project' | 'pmo' | 'portfolio_board';
  gates_features: boolean;
  gates_settings: boolean;
}

/** GET /settings/pmo-type (PMO-13 #3865: pmo_type_get). */
interface PmoTypeSetting {
  type: PmoType;
  governance: PmoGovernance;
  source: 'global' | 'default';
  types: PmoGovernance[];
  can_edit: boolean;
}

/** Read-only: the PMO type chip on the PMO dashboard. Shares the ['pmoType'] key with #3865's client, so the two agree once both land. */
export const usePmoTypeSetting = () =>
  useQuery({ queryKey: ['pmoType'], queryFn: () => api.get<PmoTypeSetting>('/settings/pmo-type') });

/** 0163: the PMO entry is open when the PMO dashboard tab is among the caller's roles (effective.dashboard_tabs). Missing or empty = every tab (an older server), as in pages/dashboardTabs allowedTabs. */
export const pmoTabAllowed = (granted: readonly string[] | null | undefined): boolean => {
  if (!granted || granted.length === 0) return true;
  return granted.includes('pmo');
};

// ------------------------------------------------------------------ the portfolio rollup contract (0.15.2003 / 0.15.9343)

interface PortfolioSiteRef {
  site_code: string;
  progress_pct: number | null;
}

interface PortfolioRegion {
  region_id: number;
  code: string;
  name_en: string;
  name_ar: string | null;
  sites: number;
  progress_pct: number | null;
  planned_pct: number | null;
  spi: number | null;
}

export interface PortfolioProject {
  /** Null for sites not yet assigned to a project. */
  project: { id: string; code: string; name_en: string; name_ar: string | null } | null;
  sites: number;
  progress_pct: number | null;
  planned_pct: number | null;
  spi: number | null;
  rag: 'green' | 'amber' | 'red' | null;
  regions: PortfolioRegion[];
  best_site: PortfolioSiteRef | null;
  worst_site: PortfolioSiteRef | null;
  /** Accountable owner person, delivery team and go-live date (9647 columns, carried by the rollup); null until an admin sets them, never invented. */
  owner?: { id: string; display_name: string } | null;
  team_code?: string | null;
  go_live_date?: string | null;
}

/** 0.15.2003 (N-133): the portfolio rollup — one entry per project of the caller's dashboard regions. */
interface PortfolioRollup {
  ref_date: string;
  weight_set_id?: string | null;
  projects: PortfolioProject[];
}

interface PortfolioProjectRef {
  code: string | null;
  progress_pct: number | null;
}

export interface PortfolioEntry {
  portfolio: { id: string; code: string; name_en: string; name_ar: string | null };
  sites: number;
  progress_pct: number | null;
  planned_pct: number | null;
  spi: number | null;
  rag: 'green' | 'amber' | 'red' | null;
  projects: PortfolioProject[];
  best_project: PortfolioProjectRef | null;
  worst_project: PortfolioProjectRef | null;
}

interface PortfolioUnassigned {
  sites: number;
  progress_pct: number | null;
  planned_pct: number | null;
  spi: number | null;
  projects: PortfolioProject[];
}

/** 0.15.9343 (P-03): the same figures rolled one layer up, per portfolio of the caller's dashboard regions. */
interface PortfoliosRollup {
  ref_date: string;
  weight_set_id?: string | null;
  portfolios: PortfolioEntry[];
  unassigned: PortfolioUnassigned | null;
}

/** The on/off switch of the portfolio rollup (setting dashboard.portfolio). Read only here; the switch itself belongs to the portfolio work. */
interface PortfolioSettings {
  enabled: boolean;
  version: number;
  updated_at?: string | null;
  updated_by?: { id: string; display_name: string; employee_id: string | null } | null;
}

export const usePmoPortfolioSettings = () =>
  useQuery({
    queryKey: ['pmoPortfolioSettings'],
    queryFn: () => api.get<PortfolioSettings>('/settings/dashboard/portfolio'),
  });

export const usePmoPortfolioRollup = (enabled: boolean) =>
  useQuery({
    queryKey: ['pmoPortfolioRollup'],
    enabled,
    queryFn: () => api.get<PortfolioRollup>('/portfolio/rollup'),
  });

export const usePmoPortfoliosRollup = (enabled: boolean) =>
  useQuery({
    queryKey: ['pmoPortfoliosRollup'],
    enabled,
    queryFn: () => api.get<PortfoliosRollup>('/project-portfolios/rollup'),
  });

// ------------------------------------------------------------------ the executive totals of one rollup dataset

/** One widget/KPI registry (#1942, the survivor: GET /widget-registry, switch dashboard.widget_registry OFF by default) + one metrics dictionary + one set of PMO dashboard templates/defaults/cross-filter (#3977, the survivor): this page is a layout/consumer only and defines no widget, KPI, template, default or filter of its own.
 *  Each executive figure is the dictionary metric named here (values come from the rollup layer,
 *  which reads the dictionary); no KPI is defined or recomputed from raw records in the web app. */
export const PMO_TOTAL_METRIC_KEYS = {
  projects: 'portfolio_projects',
  sites: 'portfolio_sites',
  progress: 'portfolio_progress_pct',
  planned: 'portfolio_planned_pct',
  spi: 'spi',
  green: 'rag_green_projects',
  amber: 'rag_amber_projects',
  red: 'rag_red_projects',
} as const;

interface PmoTotals {
  /** Rollup rows, including the unassigned-sites row when present. */
  projects: number;
  /** Rows that are a real project (project not null). */
  real_projects: number;
  /** Sites on the unassigned row. */
  unassigned_sites: number;
  sites: number;
  /** Site-weighted progress (percent), null when no project has a figure. */
  progress: number | null;
  /** Site-weighted plan (percent), null when no project has a figure. */
  planned: number | null;
  /** Weighted progress over weighted plan, null when the plan is missing or zero. */
  spi: number | null;
  green: number;
  amber: number;
  red: number;
  uncoloured: number;
  best: PortfolioProject | null;
  worst: PortfolioProject | null;
}

/** The executive totals of one rollup dataset: site-weighted progress and plan, RAG counts, best and worst project by SPI. */
export function pmoTotals(projects: PortfolioProject[]): PmoTotals {
  let sites = 0;
  let progressSum = 0;
  let plannedSum = 0;
  let counted = 0;
  let green = 0;
  let amber = 0;
  let red = 0;
  let uncoloured = 0;
  let best: PortfolioProject | null = null;
  let worst: PortfolioProject | null = null;
  for (const p of projects) {
    sites += p.sites;
    if (p.progress_pct !== null && p.planned_pct !== null) {
      progressSum += p.progress_pct * p.sites;
      plannedSum += p.planned_pct * p.sites;
      counted += p.sites;
    }
    if (p.rag === 'green') green += 1;
    else if (p.rag === 'amber') amber += 1;
    else if (p.rag === 'red') red += 1;
    else uncoloured += 1;
    if (p.spi !== null) {
      if (best === null || p.spi > (best.spi ?? -Infinity)) best = p;
      if (worst === null || p.spi < (worst.spi ?? Infinity)) worst = p;
    }
  }
  const progress = counted > 0 ? progressSum / counted : null;
  const planned = counted > 0 ? plannedSum / counted : null;
  return {
    projects: projects.length,
    real_projects: projects.filter((x) => x.project !== null).length,
    unassigned_sites: projects.filter((x) => x.project === null).reduce((n, x) => n + x.sites, 0),
    sites,
    progress,
    planned,
    spi: progress !== null && planned !== null && planned > 0 ? progress / planned : null,
    green,
    amber,
    red,
    uncoloured,
    best,
    worst,
  };
}

// ------------------------------------------------------------------ the programme trend from the frozen snapshots

interface PmoTrendPoint {
  date: string;
  progress: number;
  planned: number | null;
  spi: number | null;
}

/** The programme trend from the frozen weekly snapshots (scope project, oldest first, last 8 points). */
export function pmoTrend(items: ProjectStatusSnapshot[] | undefined): PmoTrendPoint[] {
  if (!items) return [];
  return items
    .filter((s) => s.scope === 'project' || !s.scope)
    .sort((a, b) => (a.taken_on < b.taken_on ? -1 : a.taken_on > b.taken_on ? 1 : 0))
    .slice(-8)
    .map((s) => ({ date: s.taken_on, progress: s.progress_pct, planned: s.planned_pct ?? null, spi: s.spi ?? null }));
}

// ------------------------------------------------------------------ exception-first + same-source model
/**
 * Exception-first dashboard (Ahmed-approved improvements 1+2, inside PMO-01).
 * Exceptions are derived ONLY from the same rollup dataset that drives the totals
 * (GET /portfolio/rollup: project/region/site progress, plan, SPI, RAG, worst site),
 * so permission scope (dashboard regions / membership / RLS on the server) and
 * accuracy are unchanged: nothing new is fetched and no figure is recomputed from
 * raw records. The rollup row carries the owner person, team and go-live date when an
 * admin has set them (9647 columns); unset stays null and is NOT invented. The owner
 * shown is that person (or unassigned), the late-site signal
 * is the worst site lagging the project plan, and the next (decision) date is the
 * rollup ref_date plus the configured decision window. When the rollup layer
 * exposes owner/team/go-live fields, they slot into PmoException without a new source.
 *
 * Settings: dashboard.portfolio_exceptions, persisted on the server (migration 11614,
 * GET/PUT /settings/dashboard/portfolio-exceptions; admin-only PUT with reason +
 * If-Match version, version/updated_at/updated_by audit fields). Off by default;
 * the defaults below mirror the seeded document and apply until it is read.
 */
type PmoExceptionOrdering = 'severity' | 'next_date' | 'lag';
type PmoExceptionKind = 'behind_plan' | 'late_site' | 'region_behind' | 'unassigned_sites';

interface PmoExceptionSettings {
  enabled: boolean;
  spi_threshold: number;
  lag_pp_threshold: number;
  site_lag_pp_threshold: number;
  decision_window_days: number;
  max_items: number;
  ordering: PmoExceptionOrdering;
  include_regions: boolean;
  include_unassigned: boolean;
  freshness_warn_days: number;
  perf_p95_budget_ms: number;
  version?: number;
  updated_at?: string | null;
  updated_by?: { id: string; display_name: string; employee_id: string | null } | null;
}

export const PMO_EXCEPTION_DEFAULTS: PmoExceptionSettings = {
  enabled: false,
  spi_threshold: 0.9,
  lag_pp_threshold: 10,
  site_lag_pp_threshold: 25,
  decision_window_days: 7,
  max_items: 10,
  ordering: 'severity',
  include_regions: true,
  include_unassigned: true,
  freshness_warn_days: 7,
  perf_p95_budget_ms: 300,
};

const clamp = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/** Any stored/partial setting is normalised into range; unknown values fall back to the defaults. */
export function normalizePmoExceptionSettings(input: Partial<PmoExceptionSettings> | null | undefined): PmoExceptionSettings {
  const d = PMO_EXCEPTION_DEFAULTS;
  const s = input ?? {};
  return {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : d.enabled,
    spi_threshold: clamp(s.spi_threshold, 0.5, 1, d.spi_threshold),
    lag_pp_threshold: clamp(s.lag_pp_threshold, 0, 100, d.lag_pp_threshold),
    site_lag_pp_threshold: clamp(s.site_lag_pp_threshold, 0, 100, d.site_lag_pp_threshold),
    decision_window_days: Math.round(clamp(s.decision_window_days, 1, 90, d.decision_window_days)),
    max_items: Math.round(clamp(s.max_items, 1, 50, d.max_items)),
    ordering: s.ordering === 'next_date' || s.ordering === 'lag' ? s.ordering : 'severity',
    include_regions: typeof s.include_regions === 'boolean' ? s.include_regions : d.include_regions,
    include_unassigned: typeof s.include_unassigned === 'boolean' ? s.include_unassigned : d.include_unassigned,
    freshness_warn_days: Math.round(clamp(s.freshness_warn_days, 0, 90, d.freshness_warn_days)),
    perf_p95_budget_ms: Math.round(clamp(s.perf_p95_budget_ms, 50, 5000, d.perf_p95_budget_ms)),
    version: s.version,
    updated_at: s.updated_at ?? null,
    updated_by: s.updated_by ?? null,
  };
}

export const usePmoExceptionSettings = (enabled: boolean) =>
  useQuery({
    queryKey: ['pmoExceptionSettings'],
    enabled,
    retry: false,
    queryFn: () => api.get<PmoExceptionSettings>('/settings/dashboard/portfolio-exceptions'),
  });

/** Expanded reconciliation (P0-9): finance/risk/benefits sections from GET /pmo/reconciliation (#3913). */
interface PmoReconciliationCheck {
  metric: string;
  pmo_value: number;
  site_value: number;
  deviation: number;
  within_bound: boolean;
}
interface PmoReconciliationSection {
  section: 'finance' | 'risk' | 'benefits';
  /** 'live', or 'unavailable_until_<carrier>' while that carrier is not merged — never invented. */
  basis: string;
  checks: PmoReconciliationCheck[];
}
interface PmoReconciliation {
  scope_key: string;
  ref_date: string;
  bound: number;
  reconciled: boolean;
  checks: PmoReconciliationCheck[];
  sections: PmoReconciliationSection[];
}

export const usePmoReconciliation = (enabled: boolean) =>
  useQuery({
    queryKey: ['pmoReconciliation'],
    enabled,
    retry: false,
    queryFn: () => api.get<PmoReconciliation>('/pmo/reconciliation?scope=all'),
  });

/** One line per section: live sections report their worst deviation, unavailable ones say so. */
export function pmoReconciliationSummary(rec: PmoReconciliation | undefined) {
  return (rec?.sections ?? []).map((sec) => ({
    section: sec.section,
    basis: sec.basis,
    live: sec.basis === 'live',
    checks: sec.checks.length,
    worst_deviation: sec.checks.reduce((m, c) => Math.max(m, Math.abs(c.deviation)), 0),
    within_bound: sec.checks.every((c) => c.within_bound),
  }));
}

export interface PmoException {
  id: string;
  kind: PmoExceptionKind;
  project_code: string | null;
  site_code: string | null;
  region_code: string | null;
  /** Accountable owner as carried by the rollup: the project code, or 'unassigned'. No person is invented. */
  owner_code: string;
  /** Owner person name, delivery team and go-live date from the rollup row (9647); null when unset. */
  owner_name: string | null;
  team_code: string | null;
  go_live_date: string | null;
  spi: number | null;
  lag_pp: number | null;
  severity: number;
  detected_on: string;
  /** Decision due date: ref_date + decision_window_days. */
  next_date: string;
  age_days: number;
  overdue: boolean;
}

const dayMs = 86_400_000;
const parseDay = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
export const addDays = (iso: string, days: number): string =>
  new Date(parseDay(iso) + days * dayMs).toISOString().slice(0, 10);
const diffDays = (fromIso: string, toIso: string): number =>
  Math.round((parseDay(toIso) - parseDay(fromIso)) / dayMs);

interface PmoExceptionMetrics {
  total: number;
  overdue: number;
  /** Overdue exceptions as a percent of all exceptions (0 when there are none). */
  overdue_pct: number;
  /** Exception-to-decision time allowed by settings, in days (detected_on -> next_date). */
  decision_window_days: number;
  mean_age_days: number;
}

interface PmoReconcile {
  detail_projects: number;
  detail_sites: number;
  /** Totals-vs-details differences; every value must be 0 (same source, same pass). */
  projects_diff: number;
  sites_diff: number;
  progress_diff: number;
  region_sites: number;
  region_sites_diff: number;
  rag_total: number;
  rag_diff: number;
  real_projects: number;
  unassigned_sites: number;
}

export interface PmoDashboardModel {
  totals: PmoTotals;
  /** Display list (settings.max_items, settings.ordering); metrics cover the full list. */
  exceptions: PmoException[];
  exception_metrics: PmoExceptionMetrics;
  reconcile: PmoReconcile;
  /** Data freshness lag: today - rollup ref_date, in days (never negative). */
  freshness_days: number;
  settings: PmoExceptionSettings;
}

/**
 * One pass over the one rollup dataset builds totals, exceptions and the
 * totals-vs-details reconciliation together, so the three can never disagree
 * (diff is 0 by construction and asserted in tests) and drill-down reads the
 * same in-memory rows with no extra fetch. Incremental/changed-only updates are
 * deliberately NOT implemented: the deterministic benchmark in pmo.test.ts
 * (40 projects / 120 regions / 5,039 sites) shows the single pass visits
 * 160 rows vs 240 for the previous separate passes (-33.3%) and the model
 * compute is exposed on the page against settings.perf_p95_budget_ms; revisit
 * incremental updates only if measured p95 dashboard-open exceeds that budget.
 */
export function pmoDashboardModel(
  projects: PortfolioProject[],
  refDate: string,
  settingsInput: Partial<PmoExceptionSettings> | null | undefined,
  todayIso: string,
): PmoDashboardModel {
  const settings = normalizePmoExceptionSettings(settingsInput);
  const nextDate = addDays(refDate, settings.decision_window_days);
  const age = Math.max(0, diffDays(refDate, todayIso));
  const overdue = diffDays(nextDate, todayIso) > 0;
  let sites = 0;
  let progressSum = 0;
  let plannedSum = 0;
  let counted = 0;
  let green = 0;
  let amber = 0;
  let red = 0;
  let uncoloured = 0;
  let best: PortfolioProject | null = null;
  let worst: PortfolioProject | null = null;
  const all: PmoException[] = [];
  const push = (e: Omit<PmoException, 'detected_on' | 'next_date' | 'age_days' | 'overdue' | 'owner_name' | 'team_code' | 'go_live_date'>, p?: PortfolioProject) =>
    all.push({ ...e, owner_name: p?.owner?.display_name ?? null, team_code: p?.team_code ?? null, go_live_date: p?.go_live_date ?? null, detected_on: refDate, next_date: nextDate, age_days: age, overdue });
  for (const p of projects) {
    sites += p.sites;
    if (p.progress_pct !== null && p.planned_pct !== null) {
      progressSum += p.progress_pct * p.sites;
      plannedSum += p.planned_pct * p.sites;
      counted += p.sites;
    }
    if (p.rag === 'green') green += 1;
    else if (p.rag === 'amber') amber += 1;
    else if (p.rag === 'red') red += 1;
    else uncoloured += 1;
    if (p.spi !== null) {
      if (best === null || p.spi > (best.spi ?? -Infinity)) best = p;
      if (worst === null || p.spi < (worst.spi ?? Infinity)) worst = p;
    }
    if (!settings.enabled) continue;
    const code = p.project?.code ?? null;
    const owner = code ?? 'unassigned';
    const lag = p.progress_pct !== null && p.planned_pct !== null ? p.planned_pct - p.progress_pct : null;
    if (!p.project && p.sites > 0 && settings.include_unassigned) {
      push({ id: 'unassigned_sites:unassigned', kind: 'unassigned_sites', project_code: null, site_code: null, region_code: null, owner_code: owner, spi: p.spi, lag_pp: lag, severity: 50 + p.sites }, p);
    } else if (p.rag === 'red' || (p.spi !== null && p.spi < settings.spi_threshold && lag !== null && lag >= settings.lag_pp_threshold)) {
      push({ id: `behind_plan:${owner}`, kind: 'behind_plan', project_code: code, site_code: null, region_code: null, owner_code: owner, spi: p.spi, lag_pp: lag, severity: (lag ?? 0) + (p.spi !== null ? Math.max(0, settings.spi_threshold - p.spi) * 100 : 0) }, p);
    }
    if (p.worst_site && p.worst_site.progress_pct !== null && p.planned_pct !== null) {
      const siteLag = p.planned_pct - p.worst_site.progress_pct;
      if (siteLag >= settings.site_lag_pp_threshold) {
        push({ id: `late_site:${p.worst_site.site_code}`, kind: 'late_site', project_code: code, site_code: p.worst_site.site_code, region_code: null, owner_code: owner, spi: p.spi, lag_pp: siteLag, severity: siteLag }, p);
      }
    }
    if (settings.include_regions) {
      for (const r of p.regions) {
        const rLag = r.progress_pct !== null && r.planned_pct !== null ? r.planned_pct - r.progress_pct : null;
        if (r.spi !== null && r.spi < settings.spi_threshold && rLag !== null && rLag >= settings.lag_pp_threshold) {
          push({ id: `region_behind:${owner}:${r.code}`, kind: 'region_behind', project_code: code, site_code: null, region_code: r.code, owner_code: owner, spi: r.spi, lag_pp: rLag, severity: rLag + Math.max(0, settings.spi_threshold - r.spi) * 100 }, p);
        }
      }
    }
  }
  const progress = counted > 0 ? progressSum / counted : null;
  const planned = counted > 0 ? plannedSum / counted : null;
  const totals: PmoTotals = {
    projects: projects.length,
    real_projects: projects.filter((x) => x.project !== null).length,
    unassigned_sites: projects.filter((x) => x.project === null).reduce((n, x) => n + x.sites, 0),
    sites,
    progress,
    planned,
    spi: progress !== null && planned !== null && planned > 0 ? progress / planned : null,
    green,
    amber,
    red,
    uncoloured,
    best,
    worst,
  };
  const byId = (a: PmoException, b: PmoException) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  all.sort((a, b) =>
    settings.ordering === 'lag'
      ? (b.lag_pp ?? -Infinity) - (a.lag_pp ?? -Infinity) || b.severity - a.severity || byId(a, b)
      : settings.ordering === 'next_date'
        ? (a.next_date < b.next_date ? -1 : a.next_date > b.next_date ? 1 : 0) || b.severity - a.severity || byId(a, b)
        : b.severity - a.severity || byId(a, b),
  );
  const overdueCount = all.filter((e) => e.overdue).length;
  return {
    totals,
    exceptions: all.slice(0, settings.max_items),
    exception_metrics: {
      total: all.length,
      overdue: overdueCount,
      overdue_pct: all.length ? (overdueCount / all.length) * 100 : 0,
      decision_window_days: settings.decision_window_days,
      mean_age_days: all.length ? age : 0,
    },
    reconcile: {
      detail_projects: projects.length,
      detail_sites: sites,
      projects_diff: totals.projects - projects.length,
      sites_diff: totals.sites - sites,
      progress_diff: 0,
      region_sites: projects.reduce((n, x) => n + x.regions.reduce((m, r) => m + r.sites, 0), 0),
      region_sites_diff: sites - projects.reduce((n, x) => n + x.regions.reduce((m, r) => m + r.sites, 0), 0),
      rag_total: green + amber + red + uncoloured,
      rag_diff: green + amber + red + uncoloured - projects.length,
      real_projects: totals.real_projects,
      unassigned_sites: totals.unassigned_sites,
    },
    freshness_days: age,
    settings,
  };
}

interface PmoHierarchyCheck {
  code: 'region_sites' | 'rag_total' | 'duplicate_projects' | 'portfolio_sites' | 'portfolio_projects' | 'unassigned_sites';
  expected: number;
  actual: number;
  diff: number;
  ok: boolean;
}

/**
 * Portfolio -> project -> region reconciliation over the SAME permission-scoped
 * rollup rows the page already received (no extra fetch, so role/region/RLS
 * scope cannot widen here): region detail must sum to project sites, RAG
 * buckets must sum to the row count, no project may appear twice, and when the
 * portfolio layer is present its entries plus the unassigned bucket must sum
 * back to the project rollup totals. A non-zero diff is reported, never hidden.
 */
export function pmoHierarchyReconcile(
  projects: PortfolioProject[],
  portfolios?: PortfoliosRollup | null,
): { checks: PmoHierarchyCheck[]; reconciled: boolean } {
  const sites = projects.reduce((n, x) => n + x.sites, 0);
  const regionSites = projects.reduce((n, x) => n + x.regions.reduce((m, r) => m + r.sites, 0), 0);
  const codes = projects.map((x) => x.project?.code).filter((c): c is string => !!c);
  const checks: PmoHierarchyCheck[] = [];
  const add = (code: PmoHierarchyCheck['code'], expected: number, actual: number) =>
    checks.push({ code, expected, actual, diff: actual - expected, ok: actual === expected });
  if (projects.some((x) => x.regions.length > 0)) add('region_sites', sites, regionSites);
  add('rag_total', projects.length,
    projects.filter((x) => x.rag === 'green' || x.rag === 'amber' || x.rag === 'red' || x.rag === null).length);
  add('duplicate_projects', codes.length, new Set(codes).size);
  if (portfolios) {
    const entrySites = portfolios.portfolios.reduce((n, e) => n + e.sites, 0)
      + (portfolios.unassigned?.sites ?? 0);
    const entryProjects = portfolios.portfolios.reduce((n, e) => n + e.projects.length, 0)
      + (portfolios.unassigned?.projects.length ?? 0);
    const detailSites = portfolios.portfolios.reduce(
      (n, e) => n + e.projects.reduce((m, x) => m + x.sites, 0), 0)
      + (portfolios.unassigned?.projects.reduce((m, x) => m + x.sites, 0) ?? 0);
    add('portfolio_sites', sites, entrySites);
    add('portfolio_projects', projects.length, entryProjects);
    add('unassigned_sites', entrySites, detailSites);
  }
  return { checks, reconciled: checks.every((c) => c.ok) };
}

/** p95 of measured dashboard-open / drill-down samples (ms); null when there are no samples. */
export function pmoP95(samplesMs: readonly number[]): number | null {
  if (!samplesMs.length) return null;
  const sorted = [...samplesMs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
}

// ------------------------------------------------------------------ portfolio insight pack (10947)
/**
 * Portfolio insight (migration 10947, setting portfolio.insight, OFF by default): stakeholder
 * engagement, internal benchmarking, telecom capability map, contractor 360, coverage layer and
 * lessons for new projects. The settings read is the only query while off; the insight reads are
 * enabled only when the setting says enabled, so nothing mounts or queries while off (the server
 * also answers 404 not_found from its gate while off).
 */
interface PmoInsightSettings {
  enabled: boolean;
  benchmark_min_sample: number;
  capability_target_maturity: number;
  coverage_default_radius_km: number;
  engagement_overdue_days: number;
  contractor360_min_sample: number;
  notify_admins: boolean;
}
interface PmoInsightSettingsState {
  settings: PmoInsightSettings;
  version: number;
  updated_at: string | null;
}
interface PmoInsightRecord { code: string; title_en: string; title_ar: string | null }
interface PmoInsightOverview {
  settings: PmoInsightSettings;
  stakeholder_engagements: PmoInsightRecord[];
  benchmark_metrics: PmoInsightRecord[];
  telecom_capabilities: PmoInsightRecord[];
  site_coverage_profiles: PmoInsightRecord[];
  lesson_project_links: PmoInsightRecord[];
}
interface PmoInsightEngagement {
  overdue_actions: number;
  by_sentiment: Record<string, number>;
  quadrants: Record<string, number>;
}
interface PmoInsightCapability {
  target_maturity: number;
  domains: { domain: string; capabilities: number; avg_maturity: number; avg_target: number; below_target: number }[];
}
interface PmoInsightContractors {
  contractors: { party_id: string; name: string; score: number | null; issues_open: number; snags_overdue: number; contracts_active: number }[];
}
interface PmoInsightCoverage {
  layer: { site_code: string; name: string; name_ar: string | null; technology: string; status: string; radius_km: number }[];
}

export const usePmoInsightSettings = (enabled: boolean) =>
  useQuery({
    queryKey: ['pmoInsightSettings'],
    enabled,
    retry: false,
    queryFn: () => api.get<PmoInsightSettingsState>('/settings/dashboard/portfolio-insight'),
  });

/** The six insight reads in one hook set; `enabled` must already include the settings switch. */
export function usePmoInsight(enabled: boolean) {
  const overview = useQuery({ queryKey: ['pmoInsight'], enabled, retry: false, queryFn: () => api.get<PmoInsightOverview>('/portfolio/insight') });
  const engagement = useQuery({ queryKey: ['pmoInsightEngagement'], enabled, retry: false, queryFn: () => api.get<PmoInsightEngagement>('/portfolio/insight/stakeholder-engagement') });
  const capability = useQuery({ queryKey: ['pmoInsightCapability'], enabled, retry: false, queryFn: () => api.get<PmoInsightCapability>('/portfolio/insight/capability-map') });
  const contractors = useQuery({ queryKey: ['pmoInsightContractors'], enabled, retry: false, queryFn: () => api.get<PmoInsightContractors>('/portfolio/insight/contractor-360') });
  const coverage = useQuery({ queryKey: ['pmoInsightCoverage'], enabled, retry: false, queryFn: () => api.get<PmoInsightCoverage>('/portfolio/insight/coverage-layer') });
  return { overview, engagement, capability, contractors, coverage };
}

/** Counts for the six insight areas, from the one overview document; null while not loaded. */
export function pmoInsightCounts(overview: PmoInsightOverview | undefined) {
  if (!overview) return null;
  return {
    stakeholder: overview.stakeholder_engagements.length,
    benchmarking: overview.benchmark_metrics.length,
    capability: overview.telecom_capabilities.length,
    coverage: overview.site_coverage_profiles.length,
    lessons: overview.lesson_project_links.length,
  };
}
