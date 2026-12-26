import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import { useKeyedMutation } from "./pmoMutation";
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

/** Project initiation orchestration readiness (999715): missing links named
 * by the one rules mirror; read only, can_execute hard false. */
export interface ProjectOrchestrationReadiness {
  project_id: string;
  project_code?: string;
  enabled: boolean;
  ready: boolean;
  missing: string[];
  can_execute: false;
  checks?: Record<string, unknown>;
}

export const useProjectOrchestrationReadiness = (projectId: string) =>
  useQuery({
    queryKey: [KEY, "orchestration-readiness", projectId],
    queryFn: () =>
      api.get<ProjectOrchestrationReadiness>(
        `/pmo-baseline/orchestration/readiness/${projectId}`),
    enabled: projectId.length > 0,
  });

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
  return useKeyedMutation(KEY, fn, keys);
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

/** PLC tolerance settings (PLC-069/070/071): stored caps, off by default.
 *  The assess door reads the stored caps only; it writes nothing. */
export interface PlcToleranceCap {
  level: string; dimension: string; source: string;
  absolute?: number | null; relative_pct?: number | null; unit: string; locked?: boolean;
}
export interface PlcToleranceSettings {
  enabled: boolean; escalate_to: string; splitting_window_days: number; caps: PlcToleranceCap[];
}
export interface PlcToleranceSettingsState { settings: PlcToleranceSettings; version: number; updated_at: string | null }
export interface PlcToleranceAssessment {
  dimension: string; mayCommit: boolean; writes: false; settings_version: number;
  tolerance: { cap: number; unit: string; bindingLevel: string; bindingSource: string; bindingForm: string };
  assessment: { verdict: string; mayCommit: boolean; escalateTo: string | null };
  splitting: { splittingDetected: boolean; cumulativeAmount: number; countedRequestIds: string[] };
  variance: { opensDecision: true; rewritesBaseline: false } | null;
}
export const usePlcToleranceSettings = () =>
  useQuery({ queryKey: [KEY, "plc-tolerance-settings"], queryFn: () => api.get<PlcToleranceSettingsState>("/pmo-baseline/plc-tolerance/settings") });
export const useSavePlcToleranceSettings = () =>
  usePmoBaselineMutation<PlcToleranceSettingsState, { settings: PlcToleranceSettings; reason: string; version?: number }>((body) =>
    api.post("/pmo-baseline/plc-tolerance/settings", { body }),
  );
export const useAssessPlcTolerance = () =>
  usePmoBaselineMutation<PlcToleranceAssessment, { dimension: string; baseline_value: number | null; forecast_deviation: number; actual_deviation: number }>((body) =>
    api.post("/pmo-baseline/plc-tolerance/assess", { body }),
  );

/** PLC governance settings (PLC-063..068): stored matrix and decision
 *  policy, off by default. The assess door reads the stored policy only. */
export interface PlcGovernanceSettings {
  enabled: boolean;
  matrix: Record<string, unknown>[];
  decision: Record<string, unknown>;
  separation: Record<string, unknown>;
  delegation: Record<string, unknown>;
  alternate: Record<string, unknown>;
  revocation: Record<string, unknown>;
  escalation: Record<string, unknown>;
}
export interface PlcGovernanceSettingsState { settings: PlcGovernanceSettings; version: number; updated_at: string | null }
export interface PlcGovernanceAssessment {
  writes: false; mayApprove: boolean; settings_version: number;
  matrix: { accountable: string; executor: string; reviewer: string; approver: string };
  decision: { verdict: string; quorumMet: boolean; approvals: number; rejections: number };
  escalation: { currentStep: string | null; timeoutApproves: false };
}
export const usePlcGovernanceSettings = () =>
  useQuery({ queryKey: [KEY, "plc-governance-settings"], queryFn: () => api.get<PlcGovernanceSettingsState>("/pmo-baseline/plc-governance/settings") });
export const useSavePlcGovernanceSettings = () =>
  usePmoBaselineMutation<PlcGovernanceSettingsState, { settings: PlcGovernanceSettings; reason: string; version?: number }>((body) =>
    api.post("/pmo-baseline/plc-governance/settings", { body }),
  );
export const useAssessPlcGovernance = () =>
  usePmoBaselineMutation<PlcGovernanceAssessment, Record<string, unknown>>((body) =>
    api.post("/pmo-baseline/plc-governance/assess", { body }),
  );

/** PLC-063..071 persisted lifecycle (migration 12078): live decisions,
 *  votes, delegations, alternates, revocations, deviation register. */
export interface PlcDecisionRow {
  id: string; scope_type: string; scope_ref: string; decision_type: string;
  title: string; status: string; accountable_id: string; escalation_step: string | null;
  opened_at: string; decided_at: string | null;
}
export interface PlcDeviationRow {
  id: string; project_ref: string; dimension: string; status: string; verdict: string;
  cap: number; unit: string; baseline_version: number; created_at: string;
}
export const usePlcDecisions = () =>
  useQuery({ queryKey: [KEY, "plc-decisions"], queryFn: () => api.get<{ items: PlcDecisionRow[] }>("/pmo-baseline/plc-governance/decisions") });
export const useOpenPlcDecision = () =>
  usePmoBaselineMutation<PlcDecisionRow, Record<string, unknown>>((body) =>
    api.post("/pmo-baseline/plc-governance/decisions", { body }));
export const useVotePlcDecision = () =>
  usePmoBaselineMutation<{ decision: PlcDecisionRow }, { id: string; body: Record<string, unknown> }>(({ id, body }) =>
    api.post(`/pmo-baseline/plc-governance/decisions/${id}/vote`, { body }));
export const usePlcGovernanceTick = () =>
  usePmoBaselineMutation<{ escalated: PlcDecisionRow[]; timeout_approves: false }, Record<string, never>>((body) =>
    api.post("/pmo-baseline/plc-governance/tick", { body }));
export const usePlcDeviations = () =>
  useQuery({ queryKey: [KEY, "plc-deviations"], queryFn: () => api.get<{ items: PlcDeviationRow[] }>("/pmo-baseline/plc-tolerance/deviations") });
export const useOpenPlcDeviation = () =>
  usePmoBaselineMutation<{ deviation: PlcDeviationRow; may_commit: boolean; opens_decision: boolean }, Record<string, unknown>>((body) =>
    api.post("/pmo-baseline/plc-tolerance/deviations", { body }));
export const useSettlePlcDeviation = () =>
  usePmoBaselineMutation<PlcDeviationRow, { id: string; body: Record<string, unknown> }>(({ id, body }) =>
    api.post(`/pmo-baseline/plc-tolerance/deviations/${id}/settle`, { body }));

/** PMI uncertainty simulation (12113): dry Monte Carlo/PERT, baseline never changed. Off by default. */
export interface PmiUncertaintySettings {
  enabled: boolean; default_iterations: number; max_iterations: number; max_drivers: number;
  confidence_levels: number[]; default_confidence: number;
  distribution: "triangular" | "beta_pert"; sensitivity_enabled: boolean;
  ask_context_enabled: boolean; mobile_enabled: boolean; notify_on_breach: boolean;
  version: number; can_edit: boolean;
}
export interface PmiUncertaintyResult {
  dry_run: true; baseline_ref: string; baseline_changed: false; unit: string;
  iterations: number; seed: number;
  pert: { expected: number; sigma: number };
  percentiles: Record<string, number>;
  confidence: number; value_at_confidence: number; contingency: number;
  probability_within_target: number | null;
  sensitivity: { driver_id: string; label: string; correlation: number; swing: number }[];
  problems: string[];
}
export const usePmiUncertaintySettings = () =>
  useQuery({ queryKey: [KEY, "pmi-uncertainty-settings"], retry: false, queryFn: () => api.get<PmiUncertaintySettings>("/pmo-baseline/pmi-uncertainty/settings") });
export const useSavePmiUncertaintySettings = () =>
  usePmoBaselineMutation<PmiUncertaintySettings, { settings: Omit<PmiUncertaintySettings, "version" | "can_edit">; reason: string; version?: number }>((body) =>
    api.post("/pmo-baseline/pmi-uncertainty/settings", { body }));
export const useSimulatePmiUncertainty = () =>
  usePmoBaselineMutation<PmiUncertaintyResult, Record<string, unknown>>((body) =>
    api.post("/pmo-baseline/pmi-uncertainty/simulate", { body }));

/** Budget, reserve and unified governance layers (initiation, #3914):
 *  one budget model over the stored tolerance caps and the one quorum. */
export interface PlcBudgetRow {
  id: string; project_ref: string; currency: string; base_estimate: number;
  contingency_reserve: number; management_reserve: number;
  funding_source: string; funding_amount: number;
  contingency_drawn: number; management_drawn: number;
}
export const usePlcBudgets = () =>
  useQuery({ queryKey: [KEY, "plc-budgets"], queryFn: () =>
    api.get<{ items: { budget: PlcBudgetRow }[] }>("/pmo-baseline/plc-budget/budgets") });
export const useAssessPlcBudget = () =>
  usePmoBaselineMutation<Record<string, unknown>, Record<string, unknown>>((body) =>
    api.post("/pmo-baseline/plc-budget/assess", { body }));
export const useCreatePlcBudget = () =>
  usePmoBaselineMutation<Record<string, unknown>, Record<string, unknown>>((body) =>
    api.post("/pmo-baseline/plc-budget/budgets", { body }));
export const usePlcReserveDrawdown = () =>
  usePmoBaselineMutation<Record<string, unknown>, { id: string; body: Record<string, unknown> }>(({ id, body }) =>
    api.post(`/pmo-baseline/plc-budget/budgets/${id}/drawdown`, { body }));
export const useResolvePlcGovernanceLayer = () =>
  usePmoBaselineMutation<Record<string, unknown>, Record<string, unknown>>((body) =>
    api.post("/pmo-baseline/plc-governance/layer", { body }));
