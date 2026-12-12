import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** PMO bundle J-3 (migrations 9680-9686): the baseline and measurement surface (chosen writer with cut-off date, cost matching and the earned-value gate, financial periods, the "unavailable" state, the timesheet actuals feed, the shared scenario identity, settings and counters). */
export type PmoBaselineStatus = S["PmoBaselineStatus"];
export type BaselineVersion = S["BaselineVersion"];
export type BaselineVersions = S["BaselineVersions"];
export type EvmStatus = S["EvmStatus"];
export type EvmAvailability = S["EvmAvailability"];
export type TaskProgress = S["TaskProgress"];
export type ActualsSummary = S["ActualsSummary"];
export type FinancialPeriod = S["FinancialPeriod"];
export type FinancialPeriods = S["FinancialPeriods"];
export type FinancialPeriodMatch = S["FinancialPeriodMatch"];
export type PersonRate = S["PersonRate"];
export type PmoScenario = S["PmoScenario"];
export type PmoScenarios = S["PmoScenarios"];
export type PmoBaselineCounters = S["PmoBaselineCounters"];
export type PmoBaselineRollup = S["PmoBaselineRollup"];
export type PmoBaselineCreateDraftInput = S["PmoBaselineCreateDraftInput"];
export type PmoBaselineEntryInput = S["PmoBaselineEntryInput"];
export type PmoBaselineApproveInput = S["PmoBaselineApproveInput"];
export type PmoBaselineCostInput = S["PmoBaselineCostInput"];
export type PmoBaselineReasonInput = S["PmoBaselineReasonInput"];
export type FinancialPeriodInput = S["FinancialPeriodInput"];
export type PersonRateInput = S["PersonRateInput"];
export type PmoScenarioInput = S["PmoScenarioInput"];
export type PmoScenarioLinkInput = S["PmoScenarioLinkInput"];
export type PmoScenarioStatusInput = S["PmoScenarioStatusInput"];
export type PmoBaselineRollupInput = S["PmoBaselineRollupInput"];

const KEY = "pmoBaseline";

export const usePmoBaselineStatus = () =>
  useQuery({ queryKey: [KEY, "status"], queryFn: () => api.get<PmoBaselineStatus>("/pmo-baseline/status") });

export const usePmoBaselineVersions = () =>
  useQuery({ queryKey: [KEY, "versions"], queryFn: () => api.get<BaselineVersions>("/pmo-baseline/versions") });

export const usePmoBaselineVersion = (versionId: string) =>
  useQuery({
    queryKey: [KEY, "version", versionId],
    queryFn: () => api.get<BaselineVersion>(`/pmo-baseline/versions/${versionId}`),
    enabled: versionId.length > 0,
  });

export const usePmoEvmStatus = (siteId: string) =>
  useQuery({
    queryKey: [KEY, "evm", siteId],
    queryFn: () => api.get<EvmStatus>(`/pmo-baseline/evm/${siteId}`),
    enabled: siteId.length > 0,
  });

export const usePmoEvmAvailability = (siteId: string) =>
  useQuery({
    queryKey: [KEY, "evm-availability", siteId],
    queryFn: () => api.get<EvmAvailability>(`/pmo-baseline/evm/${siteId}/availability`),
    enabled: siteId.length > 0,
  });

export const usePmoTaskProgress = (siteId: string) =>
  useQuery({
    queryKey: [KEY, "progress", siteId],
    queryFn: () => api.get<TaskProgress>(`/pmo-baseline/progress/${siteId}`),
    enabled: siteId.length > 0,
  });

export const usePmoActualsSummary = (siteId: string) =>
  useQuery({
    queryKey: [KEY, "actuals", siteId],
    queryFn: () => api.get<ActualsSummary>(`/pmo-baseline/actuals/${siteId}`),
    enabled: siteId.length > 0,
  });

export const usePmoFinancialPeriods = () =>
  useQuery({ queryKey: [KEY, "periods"], queryFn: () => api.get<FinancialPeriods>("/pmo-baseline/periods") });

export const useMatchPmoFinancialPeriod = (date: string, currency: string) =>
  useQuery({
    queryKey: [KEY, "period-match", date, currency],
    queryFn: () => api.get<FinancialPeriodMatch>(`/pmo-baseline/periods/match?date=${date}&currency=${currency}`),
    enabled: date.length > 0 && currency.length > 0,
  });

export const usePmoScenarios = () =>
  useQuery({ queryKey: [KEY, "scenarios"], queryFn: () => api.get<PmoScenarios>("/pmo-baseline/scenarios") });

export const usePmoScenario = (scenarioId: string) =>
  useQuery({
    queryKey: [KEY, "scenario", scenarioId],
    queryFn: () => api.get<PmoScenario>(`/pmo-baseline/scenarios/${scenarioId}`),
    enabled: scenarioId.length > 0,
  });

export const usePmoBaselineCounters = () =>
  useQuery({ queryKey: [KEY, "counters"], queryFn: () => api.get<PmoBaselineCounters>("/pmo-baseline/counters") });

function usePmoBaselineMutation<T, V>(fn: (v: V) => Promise<T>, keys: string[][] = []) {
  const qc = useQueryClient();
  return useMutation<T, ApiError, V>({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [KEY] });
      for (const k of keys) void qc.invalidateQueries({ queryKey: k });
    },
  });
}

export const useCreatePmoBaselineDraft = () =>
  usePmoBaselineMutation<BaselineVersion, PmoBaselineCreateDraftInput>((body) =>
    api.post("/pmo-baseline/versions/draft", { body }),
  );

export const useSavePmoBaselineEntry = (versionId: string) =>
  usePmoBaselineMutation<BaselineVersion, PmoBaselineEntryInput>((body) =>
    api.post(`/pmo-baseline/versions/${versionId}/entries`, { body }),
  );

export const useApprovePmoBaselineVersion = (versionId: string) =>
  usePmoBaselineMutation<BaselineVersion, PmoBaselineApproveInput>((body) =>
    api.post(`/pmo-baseline/versions/${versionId}/approve`, { body }),
  );

export const useSavePmoBaselineCost = (versionId: string) =>
  usePmoBaselineMutation<BaselineVersion, PmoBaselineCostInput>((body) =>
    api.post(`/pmo-baseline/versions/${versionId}/costs`, { body }),
  );

export const useMatchPmoBaselineCosts = (versionId: string) =>
  usePmoBaselineMutation<{ version_id: string; cut_off_date: string | null; matched: number }, PmoBaselineReasonInput>((body) =>
    api.post(`/pmo-baseline/versions/${versionId}/match-costs`, { body }),
  );

export const useSavePmoFinancialPeriod = () =>
  usePmoBaselineMutation<FinancialPeriod, FinancialPeriodInput>((body) =>
    api.post("/pmo-baseline/periods", { body }),
  );

export const useClosePmoFinancialPeriod = (periodId: string) =>
  usePmoBaselineMutation<{ id: string; code: string; status: string }, PmoBaselineReasonInput>((body) =>
    api.post(`/pmo-baseline/periods/${periodId}/close`, { body }),
  );

export const useSavePmoPersonRate = () =>
  usePmoBaselineMutation<PersonRate, PersonRateInput>((body) =>
    api.post("/pmo-baseline/person-rates", { body }),
  );

export const useCreatePmoScenario = () =>
  usePmoBaselineMutation<PmoScenario, PmoScenarioInput>((body) =>
    api.post("/pmo-baseline/scenarios", { body }),
  );

export const useLinkPmoScenario = (scenarioId: string) =>
  usePmoBaselineMutation<PmoScenario, PmoScenarioLinkInput>((body) =>
    api.post(`/pmo-baseline/scenarios/${scenarioId}/links`, { body }),
  );

export const useSetPmoScenarioStatus = (scenarioId: string) =>
  usePmoBaselineMutation<PmoScenario, PmoScenarioStatusInput>((body) =>
    api.post(`/pmo-baseline/scenarios/${scenarioId}/status`, { body }),
  );

export const usePmoBaselineRollup = () =>
  usePmoBaselineMutation<PmoBaselineRollup, PmoBaselineRollupInput>((body) =>
    api.post("/pmo-baseline/rollup", { body }),
  );

/** EVM control-account settings (9923): variance thresholds and the forecast method. Off by default. */
export interface PmoEvmSettings {
  enabled: boolean; currency: string; variance_threshold_pct: number; variance_threshold_amount: number;
  require_variance_narrative: boolean; eac_method: string; forecast_methods: string[];
}
export interface PmoEvmSettingsState { settings: PmoEvmSettings; version: number; updated_at: string | null }
export const usePmoEvmSettings = () =>
  useQuery({ queryKey: [KEY, "evm-settings"], queryFn: () => api.get<PmoEvmSettingsState>("/pmo-baseline/evm/settings") });
export const useSavePmoEvmSettings = () =>
  usePmoBaselineMutation<PmoEvmSettingsState, { settings: PmoEvmSettings; reason: string; version?: number }>((body) =>
    api.post("/pmo-baseline/evm/settings", { body }),
  );
