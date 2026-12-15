/** PMO foundation client (bundle J-1): portfolios/projects/regions/metrics/settings hooks. Renamed from api/pmo.ts so it does not collide with the PMO entry carrier's api/pmo.ts; one client module per layer, composed at merge. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { components } from "./schema";

/** PMO foundation (contract 0.15.9643, migrations 9643-9646). */
type S = components["schemas"];
export type PmoPortfolio = S["PmoPortfolio"];
export type PmoPortfolioList = S["PmoPortfolioList"];
export type PmoProject = S["PmoProject"];
export type PmoProjectList = S["PmoProjectList"];
export type PmoRollup = S["PmoRollup"];
export type PmoMemberList = S["PmoMemberList"];
export type PmoPortfolioSites = S["PmoPortfolioSites"];
export type PmoRegionList = S["PmoRegionList"];
export type PmoRegionSites = S["PmoRegionSites"];
export type PmoStrategy = S["PmoStrategy"];
export type PmoStrategyList = S["PmoStrategyList"];
export type PmoStrategyGoals = S["PmoStrategyGoals"];
export type PmoStrategicFit = S["PmoStrategicFit"];
export type PmoTermination = S["PmoTermination"];
export type PmoRebalanceRun = S["PmoRebalanceRun"];
export type PmoMetricDefinitionList = S["PmoMetricDefinitionList"];
export type PmoMetricValue = S["PmoMetricValue"];
export type PmoMetricsComputed = S["PmoMetricsComputed"];
export type PmoReconciliation = S["PmoReconciliation"];
export type PmoContractorCheck = S["PmoContractorCheck"];
export type PmoAlerts = S["PmoAlerts"];
export type PmoSettings = S["PmoSettings"];

export const usePmoPortfolios = () =>
  useQuery({
    queryKey: ["pmoPortfolios"],
    queryFn: () => api.get<PmoPortfolioList>("/pmo/portfolios"),
  });

export const usePmoRollup = (id: string, refDate?: string) =>
  useQuery({
    queryKey: ["pmoRollup", id, refDate ?? ""],
    queryFn: () => api.get<PmoRollup>(`/pmo/portfolios/${id}/rollup`, { query: { ref_date: refDate } }),
    enabled: !!id,
  });

export const usePmoProjects = (portfolioId?: string) =>
  useQuery({
    queryKey: ["pmoProjects", portfolioId ?? ""],
    queryFn: () =>
      portfolioId
        ? api.get<PmoProjectList>(`/pmo/portfolios/${portfolioId}/projects`)
        : api.get<PmoProjectList>("/pmo/projects"),
  });

export const usePmoProject = (projectId: string) =>
  useQuery({
    queryKey: ["pmoProject", projectId],
    queryFn: () => api.get<PmoProject>(`/pmo/projects/${projectId}`),
    enabled: !!projectId,
  });

export const usePmoPortfolioSites = (portfolioId: string) =>
  useQuery({
    queryKey: ["pmoPortfolioSites", portfolioId],
    queryFn: () => api.get<PmoPortfolioSites>(`/pmo/portfolios/${portfolioId}/sites`),
    enabled: !!portfolioId,
  });

export const usePmoRegions = () =>
  useQuery({
    queryKey: ["pmoRegions"],
    queryFn: () => api.get<PmoRegionList>("/pmo/regions"),
  });

export const usePmoRegionSites = (regionId: number) =>
  useQuery({
    queryKey: ["pmoRegionSites", regionId],
    queryFn: () => api.get<PmoRegionSites>(`/pmo/regions/${regionId}/sites`),
  });

export const usePmoMetricDefinitions = () =>
  useQuery({
    queryKey: ["pmoMetricDefinitions"],
    queryFn: () => api.get<PmoMetricDefinitionList>("/pmo/metrics/definitions"),
  });

export const usePmoMetricValue = (key: string, scope = "all", refDate?: string) =>
  useQuery({
    queryKey: ["pmoMetricValue", key, scope, refDate ?? ""],
    queryFn: () =>
      api.get<PmoMetricValue>(`/pmo/metrics/${key}/value`, { query: { scope, ref_date: refDate } }),
    enabled: !!key,
  });

export const usePmoReconciliation = (scope = "all", refDate?: string) =>
  useQuery({
    queryKey: ["pmoReconciliation", scope, refDate ?? ""],
    queryFn: () => api.get<PmoReconciliation>("/pmo/reconciliation", { query: { scope, ref_date: refDate } }),
  });

export const usePmoAlerts = (portfolioId: string) =>
  useQuery({
    queryKey: ["pmoAlerts", portfolioId],
    queryFn: () => api.get<PmoAlerts>("/pmo/alerts", { query: { portfolio: portfolioId } }),
    enabled: !!portfolioId,
  });

export const usePmoSettings = () =>
  useQuery({
    queryKey: ["pmoSettings"],
    queryFn: () => api.get<PmoSettings>("/settings/pmo"),
  });

type PmoSettingsBody = {
  reason: string;
  export?: { default_format?: "xlsx" | "csv"; notify_on_done?: boolean; include_audit?: boolean };
  allocation?: { default_weekly_hours?: number; allow_overload?: boolean };
  reports?: { default_scope?: string; include_unverified?: boolean };
  rounding?: { deviation_bound?: number };
  reconciliation?: { enabled?: boolean };
  strategy?: { fit_weight?: number };
  contracts?: { contractor_freshness_days?: number };
  metrics?: { scope_default?: string };
  portfolio?: { operator_enabled?: boolean; operator_can_manage_members?: boolean; operator_can_assign_projects?: boolean; operator_can_assign_sites?: boolean };
};

export function useSavePmoSettings() {
  const qc = useQueryClient();
  return useMutation<PmoSettings, ApiError, { version: number; body: PmoSettingsBody }>({
    mutationFn: ({ version, body }) => api.put("/settings/pmo", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["pmoSettings"] });
    },
  });
}

export function useComputePmoMetrics() {
  const qc = useQueryClient();
  return useMutation<PmoMetricsComputed, ApiError, { scope_key: string; ref_date?: string }>({
    mutationFn: (body) => api.post("/pmo/metrics/compute", { body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["pmoMetricValue"] });
      void qc.invalidateQueries({ queryKey: ["pmoReconciliation"] });
    },
  });
}

