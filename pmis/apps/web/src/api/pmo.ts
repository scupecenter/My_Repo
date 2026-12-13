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

export type PmoType = 'supportive' | 'controlling' | 'directive' | 'strategic';
export const PMO_TYPES: readonly PmoType[] = ['supportive', 'controlling', 'directive', 'strategic'];

/** The governance behavior of one PMO type (PMO-13 #3865: pmo_governance). No type ever gates a feature or a setting. */
export interface PmoGovernance {
  type: PmoType;
  approval_routing: 'project' | 'pmo_approval' | 'pmo_decides' | 'portfolio_board';
  compliance_mandatory: boolean;
  direct_management: boolean;
  decision_rights: 'project' | 'pmo' | 'portfolio_board';
  gates_features: boolean;
  gates_settings: boolean;
}

/** GET /settings/pmo-type (PMO-13 #3865: pmo_type_get). */
export interface PmoTypeSetting {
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

export interface PortfolioSiteRef {
  site_code: string;
  progress_pct: number | null;
}

export interface PortfolioRegion {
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
}

/** 0.15.2003 (N-133): the portfolio rollup — one entry per project of the caller's dashboard regions. */
export interface PortfolioRollup {
  ref_date: string;
  weight_set_id?: string | null;
  projects: PortfolioProject[];
}

export interface PortfolioProjectRef {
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

export interface PortfolioUnassigned {
  sites: number;
  progress_pct: number | null;
  planned_pct: number | null;
  spi: number | null;
  projects: PortfolioProject[];
}

/** 0.15.9343 (P-03): the same figures rolled one layer up, per portfolio of the caller's dashboard regions. */
export interface PortfoliosRollup {
  ref_date: string;
  weight_set_id?: string | null;
  portfolios: PortfolioEntry[];
  unassigned: PortfolioUnassigned | null;
}

/** The on/off switch of the portfolio rollup (setting dashboard.portfolio). Read only here; the switch itself belongs to the portfolio work. */
export interface PortfolioSettings {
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

export interface PmoTotals {
  projects: number;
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

export interface PmoTrendPoint {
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
