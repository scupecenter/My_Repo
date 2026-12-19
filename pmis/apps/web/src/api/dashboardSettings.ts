import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { components } from "./schema";

/** F20 (contract 0.15.24): the global dashboard settings (targets, KPI thresholds, cards per tab and their order). */
type S = components["schemas"];
export type DashboardSettings = S["DashboardSettings"];
export type DashboardSettingsInput = S["DashboardSettingsInput"];
export type DashboardTab = "pmo" | "cw" | "te";

export const useDashboardSettings = () =>
  useQuery({
    queryKey: ["dashboardSettings"],
    queryFn: () => api.get<DashboardSettings>("/settings/dashboard"),
  });

export function useSetDashboardSettings() {
  const qc = useQueryClient();
  return useMutation<
    DashboardSettings,
    ApiError,
    { version: number; body: DashboardSettingsInput & { reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard", { version, body }),
    onSettled: () =>
      void qc.invalidateQueries({ queryKey: ["dashboardSettings"] }),
  });
}

/** 0.15.430 (settings review gap 3): the weekday of the weekly dashboard snapshot. Kept in the setting dashboard.snapshot_weekday. */
export type SnapshotSchedule = S["SnapshotSchedule"];

export const useSnapshotSchedule = () =>
  useQuery({
    queryKey: ["snapshotSchedule"],
    queryFn: () =>
      api.get<SnapshotSchedule>("/settings/dashboard/snapshot-schedule"),
  });

export function useSetSnapshotSchedule() {
  const qc = useQueryClient();
  return useMutation<
    SnapshotSchedule,
    ApiError,
    { version: number; body: { weekday: number; reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard/snapshot-schedule", { version, body }),
    onSettled: () =>
      void qc.invalidateQueries({ queryKey: ["snapshotSchedule"] }),
  });
}

/** 0.15.1220: the Project Status activities the CW and TE dashboard tabs count. Kept in the setting dashboard.tab_activities. */
export type TabActivities = S["TabActivities"];

export const useTabActivities = () =>
  useQuery({
    queryKey: ["tabActivities"],
    queryFn: () => api.get<TabActivities>("/settings/dashboard/tab-activities"),
  });

export function useSetTabActivities() {
  const qc = useQueryClient();
  return useMutation<
    TabActivities,
    ApiError,
    { version: number; body: { cw: string[]; te: string[]; reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard/tab-activities", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["tabActivities"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

/** 0.15.4682 (DAY1-16): the site-complexity weighting switch (default on). Kept in the setting dashboard.site_complexity_weighting. */
export type SiteComplexityWeighting = S["SiteComplexityWeighting"];

export const useSiteComplexityWeighting = () =>
  useQuery({
    queryKey: ["siteComplexityWeighting"],
    queryFn: () => api.get<SiteComplexityWeighting>("/settings/dashboard/site-complexity-weighting"),
  });

export function useSetSiteComplexityWeighting() {
  const qc = useQueryClient();
  return useMutation<
    SiteComplexityWeighting,
    ApiError,
    { version: number; body: { enabled: boolean; min_coefficient?: number; max_coefficient?: number; reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard/site-complexity-weighting", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["siteComplexityWeighting"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

/** 0.15.435 (settings review gap 8): the health index bands, green and amber. Kept in the setting dashboard.health_bands. */
export type HealthBands = S["HealthBands"];

export const useHealthBands = () =>
  useQuery({
    queryKey: ["healthBands"],
    queryFn: () => api.get<HealthBands>("/settings/dashboard/health-bands"),
  });

export function useSetHealthBands() {
  const qc = useQueryClient();
  return useMutation<
    HealthBands,
    ApiError,
    {
      version: number;
      body: { green: number; amber: number; reason: string };
    }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard/health-bands", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["healthBands"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

/** 0.15.432 (settings review gap 5): green and amber thresholds of the SPI, the progress against plan and the weekly velocity. Kept in the setting dashboard.progress_rag. */
export type ProgressRag = S["ProgressRag"];
export type ProgressRagInput = S["ProgressRagInput"];

export const useProgressRag = () =>
  useQuery({
    queryKey: ["progressRag"],
    queryFn: () => api.get<ProgressRag>("/settings/dashboard/progress-rag"),
  });

export function useSetProgressRag() {
  const qc = useQueryClient();
  return useMutation<
    ProgressRag,
    ApiError,
    { version: number; body: ProgressRagInput & { reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard/progress-rag", { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["progressRag"] }),
  });
}
/** 0.15.433 (settings review gap 6): the read-only change log of the Dashboard settings or the Goals settings. */
export type SettingsChangeLog = S["SettingsChangeLog"];

export const useSettingsChangeLog = (scope: "dashboard" | "goals") =>
  useQuery({
    queryKey: ["settingsChangeLog", scope],
    queryFn: () =>
      api.get<SettingsChangeLog>("/settings/change-log", { query: { scope, limit: 50 } }),
  });

/** 0.15.474 (phase 5): how the dashboard forecast takes the weekly pace, mean or linear. Kept in the setting dashboard.forecast_method. */
export type ForecastMethod = S["ForecastMethod"];

export const useForecastMethod = () =>
  useQuery({
    queryKey: ["forecastMethod"],
    queryFn: () =>
      api.get<ForecastMethod>("/settings/dashboard/forecast-method"),
  });

export function useSetForecastMethod() {
  const qc = useQueryClient();
  return useMutation<
    ForecastMethod,
    ApiError,
    { version: number; body: { method: "mean" | "linear"; reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard/forecast-method", { version, body }),
    onSettled: () =>
      void qc.invalidateQueries({ queryKey: ["forecastMethod"] }),
  });
}

/** 0.15.431 (settings review gap 3): the number of weeks the dashboard forecast averages. Kept in the setting dashboard.forecast_window_weeks. */
export type ForecastWindow = S["ForecastWindow"];

export const useForecastWindow = () =>
  useQuery({
    queryKey: ["forecastWindow"],
    queryFn: () =>
      api.get<ForecastWindow>("/settings/dashboard/forecast-window"),
  });

export function useSetForecastWindow() {
  const qc = useQueryClient();
  return useMutation<
    ForecastWindow,
    ApiError,
    { version: number; body: { weeks: number; reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard/forecast-window", { version, body }),
    onSettled: () =>
      void qc.invalidateQueries({ queryKey: ["forecastWindow"] }),
  });
}

/** 0.15.1051: the band edges and wording of the SPI and CPI labels. Kept in the setting dashboard.index_texts. */
export type IndexTextsSetting = S["IndexTexts"];

export const useIndexTexts = () =>
  useQuery({
    queryKey: ["indexTexts"],
    queryFn: () => api.get<IndexTextsSetting>("/settings/dashboard/index-texts"),
    staleTime: 5 * 60_000,
  });

export function useSetIndexTexts() {
  const qc = useQueryClient();
  return useMutation<
    IndexTextsSetting,
    ApiError,
    { version: number; body: { lower: number; upper: number; texts_en: Record<string, string>; texts_ar: Record<string, string>; reason: string } }
  >({
    mutationFn: ({ version, body }) => api.put("/settings/dashboard/index-texts", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["indexTexts"] });
    },
  });
}
/** 0.15.1190: where the dashboard progress curve reads its figures (snapshots, tasks or tasks plus the daily reports). Kept in the setting dashboard.curve_source. */
export type CurveSource = S["CurveSource"];
export type ProgressCurve = S["ProgressCurve"];

export const useCurveSource = () =>
  useQuery({
    queryKey: ["curveSource"],
    queryFn: () => api.get<CurveSource>("/settings/dashboard/curve-source"),
  });

export function useSetCurveSource() {
  const qc = useQueryClient();
  return useMutation<
    CurveSource,
    ApiError,
    { version: number; body: { source: "snapshots" | "tasks" | "tasks_reports"; reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard/curve-source", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["curveSource"] });
      void qc.invalidateQueries({ queryKey: ["progressCurve"] });
    },
  });
}

/** 0.15.1190: the curve points computed from task data (empty while the source is snapshots). */
export const useProgressCurve = (enabled: boolean) =>
  useQuery({
    queryKey: ["progressCurve"],
    enabled,
    queryFn: () => api.get<ProgressCurve>("/dashboard/progress-curve"),
  });

/** 0.15.2003 (N-133): the on/off switch of the portfolio rollup (setting dashboard.portfolio). */
type PortfolioSettings = S["PortfolioSettings"];
type PortfolioSettingsInput = S["PortfolioSettingsInput"];

export const usePortfolioSettings = () =>
  useQuery({
    queryKey: ["portfolioSettings"],
    queryFn: () => api.get<PortfolioSettings>("/settings/dashboard/portfolio"),
  });

export function useSetPortfolioSettings() {
  const qc = useQueryClient();
  return useMutation<
    PortfolioSettings,
    ApiError,
    { version: number; body: PortfolioSettingsInput & { reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard/portfolio", { version, body }),
    onSettled: () =>
      void qc.invalidateQueries({ queryKey: ["portfolioSettings"] }),
  });
}

/** 0.15.10570 (C5-2): the milestone weight suggestion setting. The suggestion is advice only and is never applied automatically; these switches control showing it, its difference, the over-100 warning and the explicit apply action. */
export type MilestoneWeightSuggestion = {
  enabled: boolean;
  show_difference: boolean;
  warn_over_100: boolean;
  allow_apply: boolean;
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
};

export const useMilestoneWeightSuggestion = () =>
  useQuery({
    queryKey: ["milestoneWeightSuggestion"],
    queryFn: () =>
      api.get<MilestoneWeightSuggestion>(
        "/settings/dashboard/milestone-weight-suggestion",
      ),
  });

export function useSetMilestoneWeightSuggestion() {
  const qc = useQueryClient();
  return useMutation<
    MilestoneWeightSuggestion,
    ApiError,
    {
      version: number;
      body: {
        enabled: boolean;
        show_difference: boolean;
        warn_over_100: boolean;
        allow_apply: boolean;
        reason: string;
      };
    }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/dashboard/milestone-weight-suggestion", {
        version,
        body,
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["milestoneWeightSuggestion"] });
      void qc.invalidateQueries({ queryKey: ["wf-milestone-weights"] });
    },
  });
}
