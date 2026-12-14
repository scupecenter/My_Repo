import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** PMO bundle J-4 (migrations 9690-9699): the missing-features surface (programmes, dependencies, change control, Monte Carlo, optimization, capacity, AI planning, stakeholders, audit packages, roadmap, lessons, benefits rollup, comments, controlled documents, executive portal). */
export type PmoFeaturesSettings = S["PmoFeaturesSettings"];
export type PmoFeaturesSettingsPutInput = S["PmoFeaturesSettingsPutInput"];
export type PmoFeaturesRefs = S["PmoFeaturesRefs"];
export type PmoProgramme = S["PmoProgramme"];
export type PmoProgrammeInput = S["PmoProgrammeInput"];
export type PmoProgrammeProjectInput = S["PmoProgrammeProjectInput"];
export type PmoProgrammeRollup = S["PmoProgrammeRollup"];
export type PmoDependency = S["PmoDependency"];
export type PmoDependencyInput = S["PmoDependencyInput"];
export type PmoDependencyBoard = S["PmoDependencyBoard"];
export type PmoChangeBoard = S["PmoChangeBoard"];
export type PmoChangeBoardInput = S["PmoChangeBoardInput"];
export type PmoCcbMemberInput = S["PmoCcbMemberInput"];
export type PmoChange = S["PmoChange"];
export type PmoChangeInput = S["PmoChangeInput"];
export type PmoChangeDecideInput = S["PmoChangeDecideInput"];
export type PmoGateEnforceInput = S["PmoGateEnforceInput"];
export type PmoBaselineRefreezeInput = S["PmoBaselineRefreezeInput"];
export type PmoChangeLog = S["PmoChangeLog"];
export type PmoMonteCarloRun = S["PmoMonteCarloRun"];
export type PmoMonteCarloRunInput = S["PmoMonteCarloRunInput"];
export type PmoPortfolioScenario = S["PmoPortfolioScenario"];
export type PmoPortfolioScenarioInput = S["PmoPortfolioScenarioInput"];
export type PmoScenarioProjectInput = S["PmoScenarioProjectInput"];
export type PmoOptimizationRunInput = S["PmoOptimizationRunInput"];
export type PmoOptimizationRun = S["PmoOptimizationRun"];
export type PmoCapacityAllocationInput = S["PmoCapacityAllocationInput"];
export type PmoCapacityHeatmap = S["PmoCapacityHeatmap"];
export type PmoCapacityHeatmapComputeInput = S["PmoCapacityHeatmapComputeInput"];
export type PmoResourceForecast = S["PmoResourceForecast"];
export type PmoResourceForecastInput = S["PmoResourceForecastInput"];
export type PmoAiForecast = S["PmoAiForecast"];
export type PmoAiForecastComputeInput = S["PmoAiForecastComputeInput"];
export type PmoAiForecastInput = S["PmoAiForecastInput"];
export type PmoAiNextAction = S["PmoAiNextAction"];
export type PmoAiNextActionInput = S["PmoAiNextActionInput"];
export type PmoAiAssistantInput = S["PmoAiAssistantInput"];
export type PmoAiAssistant = S["PmoAiAssistant"];
export type PmoAiAssistLinkInput = S["PmoAiAssistLinkInput"];
export type PmoStakeholder = S["PmoStakeholder"];
export type PmoStakeholderInput = S["PmoStakeholderInput"];
export type PmoStakeholderMap = S["PmoStakeholderMap"];
export type PmoCommunicationPlan = S["PmoCommunicationPlan"];
export type PmoCommunicationPlanInput = S["PmoCommunicationPlanInput"];
export type PmoCommunicationItemInput = S["PmoCommunicationItemInput"];
export type PmoAuditPackage = S["PmoAuditPackage"];
export type PmoAuditPackageInput = S["PmoAuditPackageInput"];
export type PmoGateEvidence = S["PmoGateEvidence"];
export type PmoGateEvidenceInput = S["PmoGateEvidenceInput"];
export type PmoControlledDocument = S["PmoControlledDocument"];
export type PmoControlledDocumentInput = S["PmoControlledDocumentInput"];
export type PmoRoadmap = S["PmoRoadmap"];
export type PmoRoadmapItemInput = S["PmoRoadmapItemInput"];
export type PmoRoadmapScenarioInput = S["PmoRoadmapScenarioInput"];
export type PmoRoadmapMoveInput = S["PmoRoadmapMoveInput"];
export type PmoLesson = S["PmoLesson"];
export type PmoLessonInput = S["PmoLessonInput"];
export type PmoLessonSuggestInput = S["PmoLessonSuggestInput"];
export type PmoLessonSuggestionStatusInput = S["PmoLessonSuggestionStatusInput"];
export type PmoLessonRequired = S["PmoLessonRequired"];
export type PmoBenefitsRollup = S["PmoBenefitsRollup"];
export type PmoBenefitsRollupInput = S["PmoBenefitsRollupInput"];
export type PmoCommentLinkInput = S["PmoCommentLinkInput"];
export type PmoCommentLinks = S["PmoCommentLinks"];
export type PmoPortalGrantInput = S["PmoPortalGrantInput"];
export type PmoPortalView = S["PmoPortalView"];
export type PmoReasonInput = S["PmoReasonInput"];

const KEY = "pmoFeatures";

export const usePmoFeaturesSettings = () =>
  useQuery({ queryKey: [KEY, "settings"], queryFn: () => api.get<PmoFeaturesSettings>("/settings/pmo-features") });

export const usePmoFeaturesRefs = () =>
  useQuery({ queryKey: [KEY, "refs"], queryFn: () => api.get<PmoFeaturesRefs>("/pmo-features/refs") });

export const usePmoProgrammes = () =>
  useQuery({ queryKey: [KEY, "programmes"], queryFn: () => api.get<S["PmoProgrammesList"]>("/pmo-features/programmes") });

export const usePmoProgramme = (id: string) =>
  useQuery({ queryKey: [KEY, "programme", id], queryFn: () => api.get<PmoProgramme>(`/pmo-features/programmes/${id}`) });

export const usePmoProgrammeRollup = (id: string) =>
  useQuery({ queryKey: [KEY, "programme-rollup", id], queryFn: () => api.get<PmoProgrammeRollup>(`/pmo-features/programmes/${id}/rollup`) });

export const usePmoDependencies = (projectId?: string) =>
  useQuery({
    queryKey: [KEY, "dependencies", projectId ?? ""],
    queryFn: () => api.get<S["PmoDependenciesList"]>(`/pmo-features/dependencies${projectId ? `?project_id=${projectId}` : ""}`),
  });

export const usePmoDependencyBoard = (portfolio: string) =>
  useQuery({ queryKey: [KEY, "dependency-board", portfolio], queryFn: () => api.get<PmoDependencyBoard>(`/pmo-features/dependencies/board?portfolio=${portfolio}`) });

export const usePmoChangeBoards = (portfolio?: string) =>
  useQuery({
    queryKey: [KEY, "change-boards", portfolio ?? ""],
    queryFn: () => api.get<S["PmoChangeBoardsList"]>(`/pmo-features/change-boards${portfolio ? `?portfolio=${portfolio}` : ""}`),
  });

export const usePmoChanges = (params: Record<string, string> = {}) =>
  useQuery({
    queryKey: [KEY, "changes", params],
    queryFn: () => api.get<S["PmoChangesList"]>(`/pmo-features/changes${new URLSearchParams(params).toString() ? `?${new URLSearchParams(params).toString()}` : ""}`),
  });

export const usePmoChangeLog = (portfolio: string) =>
  useQuery({ queryKey: [KEY, "change-log", portfolio], queryFn: () => api.get<PmoChangeLog>(`/pmo-features/change-log?portfolio=${portfolio}`) });

export const usePmoMonteCarloRuns = (portfolio: string) =>
  useQuery({ queryKey: [KEY, "monte-carlo-runs", portfolio], queryFn: () => api.get<S["PmoMonteCarloRunsList"]>(`/pmo-features/monte-carlo/runs?portfolio=${portfolio}`) });

export const usePmoScenarios = (portfolio: string) =>
  useQuery({ queryKey: [KEY, "scenarios", portfolio], queryFn: () => api.get<S["PmoPortfolioScenariosList"]>(`/pmo-features/scenarios?portfolio=${portfolio}`) });

export const usePmoCapacityHeatmaps = (portfolio: string) =>
  useQuery({ queryKey: [KEY, "capacity-heatmaps", portfolio], queryFn: () => api.get<S["PmoCapacityHeatmapsList"]>(`/pmo-features/capacity/heatmap?portfolio=${portfolio}`) });

export const usePmoCapacityForecasts = (portfolio: string) =>
  useQuery({ queryKey: [KEY, "capacity-forecasts", portfolio], queryFn: () => api.get<S["PmoResourceForecastsList"]>(`/pmo-features/capacity/forecasts?portfolio=${portfolio}`) });

export const usePmoAiForecasts = (params: Record<string, string> = {}) =>
  useQuery({
    queryKey: [KEY, "ai-forecasts", params],
    queryFn: () => api.get<S["PmoAiForecastsList"]>(`/pmo-features/ai/forecasts${new URLSearchParams(params).toString() ? `?${new URLSearchParams(params).toString()}` : ""}`),
  });

export const usePmoAiNextActions = (params: Record<string, string> = {}) =>
  useQuery({
    queryKey: [KEY, "ai-next-actions", params],
    queryFn: () => api.get<S["PmoAiNextActionsList"]>(`/pmo-features/ai/next-actions${new URLSearchParams(params).toString() ? `?${new URLSearchParams(params).toString()}` : ""}`),
  });

export const usePmoStakeholders = (params: Record<string, string> = {}) =>
  useQuery({
    queryKey: [KEY, "stakeholders", params],
    queryFn: () => api.get<S["PmoStakeholdersList"]>(`/pmo-features/stakeholders${new URLSearchParams(params).toString() ? `?${new URLSearchParams(params).toString()}` : ""}`),
  });

export const usePmoStakeholderMap = (portfolio: string) =>
  useQuery({ queryKey: [KEY, "stakeholder-map", portfolio], queryFn: () => api.get<PmoStakeholderMap>(`/pmo-features/stakeholder-map?portfolio=${portfolio}`) });

export const usePmoCommsPlans = (portfolio: string) =>
  useQuery({ queryKey: [KEY, "comms-plans", portfolio], queryFn: () => api.get<S["PmoCommunicationPlansList"]>(`/pmo-features/communication-plans?portfolio=${portfolio}`) });

export const usePmoAuditPackages = (params: Record<string, string> = {}) =>
  useQuery({
    queryKey: [KEY, "audit-packages", params],
    queryFn: () => api.get<S["PmoAuditPackagesList"]>(`/pmo-features/audit-packages${new URLSearchParams(params).toString() ? `?${new URLSearchParams(params).toString()}` : ""}`),
  });

export const usePmoGateEvidence = (params: Record<string, string> = {}) =>
  useQuery({
    queryKey: [KEY, "gate-evidence", params],
    queryFn: () => api.get<S["PmoGateEvidenceList"]>(`/pmo-features/gate-evidence${new URLSearchParams(params).toString() ? `?${new URLSearchParams(params).toString()}` : ""}`),
  });

export const usePmoControlledDocuments = (params: Record<string, string> = {}) =>
  useQuery({
    queryKey: [KEY, "controlled-documents", params],
    queryFn: () => api.get<S["PmoControlledDocumentsList"]>(`/pmo-features/controlled-documents${new URLSearchParams(params).toString() ? `?${new URLSearchParams(params).toString()}` : ""}`),
  });

export const usePmoRoadmap = (portfolio: string) =>
  useQuery({ queryKey: [KEY, "roadmap", portfolio], queryFn: () => api.get<PmoRoadmap>(`/pmo-features/roadmap?portfolio=${portfolio}`) });

export const usePmoLessons = (params: Record<string, string> = {}) =>
  useQuery({
    queryKey: [KEY, "lessons", params],
    queryFn: () => api.get<S["PmoLessonsList"]>(`/pmo-features/lessons${new URLSearchParams(params).toString() ? `?${new URLSearchParams(params).toString()}` : ""}`),
  });

export const usePmoLessonRequired = (params: Record<string, string>) =>
  useQuery({
    queryKey: [KEY, "lesson-required", params],
    queryFn: () => api.get<PmoLessonRequired>(`/pmo-features/lessons/required?${new URLSearchParams(params).toString()}`),
  });

export const usePmoBenefitsRollup = (params: Record<string, string> = {}) =>
  useQuery({
    queryKey: [KEY, "benefits-rollup", params],
    queryFn: () => api.get<S["PmoBenefitsRollupsList"]>(`/pmo-features/benefits/rollup${new URLSearchParams(params).toString() ? `?${new URLSearchParams(params).toString()}` : ""}`),
  });

export const usePmoComments = (params: Record<string, string>) =>
  useQuery({
    queryKey: [KEY, "comments", params],
    queryFn: () => api.get<PmoCommentLinks>(`/pmo-features/comments?${new URLSearchParams(params).toString()}`),
  });

export const usePmoPortalView = (portfolio: string) =>
  useQuery({ queryKey: [KEY, "portal-view", portfolio], queryFn: () => api.get<PmoPortalView>(`/pmo-features/portal/view?portfolio=${portfolio}`) });

function usePmoMutation<T, V>(fn: (v: V) => Promise<T>, keys: string[][] = []) {
  const qc = useQueryClient();
  return useMutation<T, ApiError, V>({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [KEY] });
      for (const k of keys) void qc.invalidateQueries({ queryKey: k });
    },
  });
}

export function useSavePmoFeaturesSettings() {
  return usePmoMutation<PmoFeaturesSettings, { version: number; body: PmoFeaturesSettingsPutInput }>(
    ({ version, body }) => api.put("/settings/pmo-features", { version, body }),
    [["settings", "pmo-features"]],
  );
}

export function useCreatePmoProgramme() {
  return usePmoMutation<PmoProgramme, PmoProgrammeInput>((body) => api.post("/pmo-features/programmes", { body }));
}

export function useUpdatePmoProgramme() {
  return usePmoMutation<PmoProgramme, { id: string; version: number; body: PmoProgrammeInput }>(
    ({ id, version, body }) => api.put(`/pmo-features/programmes/${id}`, { version, body }),
  );
}

export function useAddPmoProgrammeProject() {
  return usePmoMutation<PmoProgramme, { id: string; body: PmoProgrammeProjectInput }>(
    ({ id, body }) => api.post(`/pmo-features/programmes/${id}/projects`, { body }),
  );
}

export function useRemovePmoProgrammeProject() {
  return usePmoMutation<PmoProgramme, { id: string; body: PmoProgrammeProjectInput }>(
    ({ id, body }) => api.post(`/pmo-features/programmes/${id}/projects/remove`, { body }),
  );
}

export function useCreatePmoDependency() {
  return usePmoMutation<PmoDependency, PmoDependencyInput>((body) => api.post("/pmo-features/dependencies", { body }));
}

export function useUpdatePmoDependency() {
  return usePmoMutation<PmoDependency, { id: string; version: number; body: PmoDependencyInput }>(
    ({ id, version, body }) => api.put(`/pmo-features/dependencies/${id}`, { version, body }),
  );
}

export function usePropagatePmoDependency() {
  return usePmoMutation<unknown, { id: string; body: PmoReasonInput }>(
    ({ id, body }) => api.post(`/pmo-features/dependencies/${id}/propagate`, { body }),
  );
}

export function useCreatePmoChangeBoard() {
  return usePmoMutation<S["PmoIdResult"], PmoChangeBoardInput>((body) => api.post("/pmo-features/change-boards", { body }));
}

export function useSavePmoCcbMember() {
  return usePmoMutation<unknown, { id: string; body: PmoCcbMemberInput }>(
    ({ id, body }) => api.post(`/pmo-features/change-boards/${id}/members`, { body }),
  );
}

export function useCreatePmoChange() {
  return usePmoMutation<PmoChange, PmoChangeInput>((body) => api.post("/pmo-features/changes", { body }));
}

export function useUpdatePmoChange() {
  return usePmoMutation<PmoChange, { id: string; version: number; body: PmoChangeInput }>(
    ({ id, version, body }) => api.put(`/pmo-features/changes/${id}`, { version, body }),
  );
}

export function useDecidePmoChange() {
  return usePmoMutation<PmoChange, { id: string; body: PmoChangeDecideInput }>(
    ({ id, body }) => api.post(`/pmo-features/changes/${id}/decide`, { body }),
  );
}

export function useEnforcePmoGate() {
  return usePmoMutation<unknown, PmoGateEnforceInput>((body) => api.post("/pmo-features/changes/enforce", { body }));
}

export function useRefreezePmoBaseline() {
  return usePmoMutation<unknown, PmoBaselineRefreezeInput>((body) => api.post("/pmo-features/changes/refreeze", { body }));
}

export function useCreatePmoMonteCarloRun() {
  return usePmoMutation<PmoMonteCarloRun, PmoMonteCarloRunInput>((body) => api.post("/pmo-features/monte-carlo/runs", { body }));
}

export function useCreatePmoScenario() {
  return usePmoMutation<PmoPortfolioScenario, PmoPortfolioScenarioInput>((body) => api.post("/pmo-features/scenarios", { body }));
}

export function useUpdatePmoScenario() {
  return usePmoMutation<PmoPortfolioScenario, { id: string; version: number; body: PmoPortfolioScenarioInput }>(
    ({ id, version, body }) => api.put(`/pmo-features/scenarios/${id}`, { version, body }),
  );
}

export function useSavePmoScenarioProject() {
  return usePmoMutation<unknown, { id: string; body: PmoScenarioProjectInput }>(
    ({ id, body }) => api.post(`/pmo-features/scenarios/${id}/projects`, { body }),
  );
}

export function useOptimizePmoScenario() {
  return usePmoMutation<PmoOptimizationRun, { id: string; body: PmoOptimizationRunInput }>(
    ({ id, body }) => api.post(`/pmo-features/scenarios/${id}/optimize`, { body }),
  );
}

export function useSavePmoCapacityAllocation() {
  return usePmoMutation<unknown, PmoCapacityAllocationInput>((body) => api.post("/pmo-features/capacity/allocations", { body }));
}

export function useComputePmoCapacityHeatmap() {
  return usePmoMutation<PmoCapacityHeatmap, PmoCapacityHeatmapComputeInput>((body) => api.post("/pmo-features/capacity/heatmap/compute", { body }));
}

export function useCreatePmoResourceForecast() {
  return usePmoMutation<PmoResourceForecast, PmoResourceForecastInput>((body) => api.post("/pmo-features/capacity/forecast", { body }));
}

export function useComputePmoAiForecast() {
  return usePmoMutation<PmoAiForecast, PmoAiForecastComputeInput>((body) => api.post("/pmo-features/ai/forecasts/compute", { body }));
}

export function useSavePmoAiForecast() {
  return usePmoMutation<PmoAiForecast, PmoAiForecastInput>((body) => api.post("/pmo-features/ai/forecasts", { body }));
}

export function useCreatePmoAiNextAction() {
  return usePmoMutation<S["PmoAiNextActionSaved"], PmoAiNextActionInput>((body) => api.post("/pmo-features/ai/next-actions", { body }));
}

export function useUpdatePmoAiNextAction() {
  return usePmoMutation<S["PmoAiNextActionSaved"], { id: string; version: number; body: PmoAiNextActionInput }>(
    ({ id, version, body }) => api.put(`/pmo-features/ai/next-actions/${id}`, { version, body }),
  );
}

export function usePmoAiAssistant() {
  return usePmoMutation<PmoAiAssistant, PmoAiAssistantInput>((body) => api.post("/pmo-features/ai/assistant", { body }));
}

export function useLinkPmoAiAssist() {
  return usePmoMutation<unknown, PmoAiAssistLinkInput>((body) => api.post("/pmo-features/ai/assist-links", { body }));
}

export function useCreatePmoStakeholder() {
  return usePmoMutation<S["PmoStakeholderSaved"], PmoStakeholderInput>((body) => api.post("/pmo-features/stakeholders", { body }));
}

export function useUpdatePmoStakeholder() {
  return usePmoMutation<S["PmoStakeholderSaved"], { id: string; version: number; body: PmoStakeholderInput }>(
    ({ id, version, body }) => api.put(`/pmo-features/stakeholders/${id}`, { version, body }),
  );
}

export function useCreatePmoCommsPlan() {
  return usePmoMutation<S["PmoIdResult"], PmoCommunicationPlanInput>((body) => api.post("/pmo-features/communication-plans", { body }));
}

export function useUpdatePmoCommsPlan() {
  return usePmoMutation<S["PmoIdResult"], { id: string; version: number; body: PmoCommunicationPlanInput }>(
    ({ id, version, body }) => api.put(`/pmo-features/communication-plans/${id}`, { version, body }),
  );
}

export function useCreatePmoCommsItem() {
  return usePmoMutation<unknown, { id: string; body: PmoCommunicationItemInput }>(
    ({ id, body }) => api.post(`/pmo-features/communication-plans/${id}/items`, { body }),
  );
}

export function useBuildPmoAuditPackage() {
  return usePmoMutation<PmoAuditPackage, PmoAuditPackageInput>((body) => api.post("/pmo-features/audit-packages", { body }));
}

export function useSealPmoAuditPackage() {
  return usePmoMutation<PmoAuditPackage, { id: string; body: PmoReasonInput }>(
    ({ id, body }) => api.post(`/pmo-features/audit-packages/${id}/seal`, { body }),
  );
}

export function useSavePmoGateEvidence() {
  return usePmoMutation<PmoGateEvidence, PmoGateEvidenceInput>((body) => api.post("/pmo-features/gate-evidence", { body }));
}

export function useCreatePmoControlledDocument() {
  return usePmoMutation<PmoControlledDocument, PmoControlledDocumentInput>((body) => api.post("/pmo-features/controlled-documents", { body }));
}

export function useUpdatePmoControlledDocument() {
  return usePmoMutation<PmoControlledDocument, { id: string; version: number; body: PmoControlledDocumentInput }>(
    ({ id, version, body }) => api.put(`/pmo-features/controlled-documents/${id}`, { version, body }),
  );
}

export function useCreatePmoRoadmapItem() {
  return usePmoMutation<S["PmoIdResult"], PmoRoadmapItemInput>((body) => api.post("/pmo-features/roadmap/items", { body }));
}

export function useUpdatePmoRoadmapItem() {
  return usePmoMutation<S["PmoIdResult"], { id: string; version: number; body: PmoRoadmapItemInput }>(
    ({ id, version, body }) => api.put(`/pmo-features/roadmap/items/${id}`, { version, body }),
  );
}

export function useCreatePmoRoadmapScenario() {
  return usePmoMutation<S["PmoIdResult"], PmoRoadmapScenarioInput>((body) => api.post("/pmo-features/roadmap/scenarios", { body }));
}

export function useSavePmoRoadmapMove() {
  return usePmoMutation<S["PmoRoadmapMove"], { id: string; body: PmoRoadmapMoveInput }>(
    ({ id, body }) => api.post(`/pmo-features/roadmap/scenarios/${id}/moves`, { body }),
  );
}

export function useApplyPmoRoadmapScenario() {
  return usePmoMutation<S["PmoRoadmapApplyResult"], { id: string; body: PmoReasonInput }>(
    ({ id, body }) => api.post(`/pmo-features/roadmap/scenarios/${id}/apply`, { body }),
  );
}

export function useCreatePmoLesson() {
  return usePmoMutation<S["PmoIdResult"], PmoLessonInput>((body) => api.post("/pmo-features/lessons", { body }));
}

export function useUpdatePmoLesson() {
  return usePmoMutation<S["PmoIdResult"], { id: string; version: number; body: PmoLessonInput }>(
    ({ id, version, body }) => api.put(`/pmo-features/lessons/${id}`, { version, body }),
  );
}

export function useSuggestPmoLesson() {
  return usePmoMutation<S["PmoLessonSuggestion"], { id: string; body: PmoLessonSuggestInput }>(
    ({ id, body }) => api.post(`/pmo-features/lessons/${id}/suggest`, { body }),
  );
}

export function useSetPmoLessonSuggestionStatus() {
  return usePmoMutation<unknown, { id: string; body: PmoLessonSuggestionStatusInput }>(
    ({ id, body }) => api.post(`/pmo-features/lessons/suggestions/${id}/status`, { body }),
  );
}

export function useComputePmoBenefitsRollup() {
  return usePmoMutation<PmoBenefitsRollup, PmoBenefitsRollupInput>((body) => api.post("/pmo-features/benefits/rollup", { body }));
}

export function useLinkPmoComment() {
  return usePmoMutation<unknown, PmoCommentLinkInput>((body) => api.post("/pmo-features/comments", { body }));
}

export function useSavePmoPortalGrant() {
  return usePmoMutation<unknown, PmoPortalGrantInput>((body) => api.post("/pmo-features/portal/grants", { body }));
}

/** PMO governance settings (9922): delegation limits, tolerances, NPV/IRR appraisal and the red-status narrative. Off by default. */
export interface PmoGovernanceSettings {
  enabled: boolean; currency: string; discount_rate_pct: number; hurdle_rate_pct: number;
  require_red_narrative: boolean; red_narrative_min_chars: number;
  tolerance_defaults: { cost_pct: number; schedule_days: number; scope_pct: number; benefit_pct: number; risk_exposure_pct: number };
  escalation_roles: string[];
}
export interface PmoGovernanceSettingsState { settings: PmoGovernanceSettings; version: number; updated_at: string | null }
export const usePmoGovernanceSettings = () =>
  useQuery({ queryKey: [KEY, "governance-settings"], queryFn: () => api.get<PmoGovernanceSettingsState>("/pmo-features/governance/settings") });
export function useSavePmoGovernanceSettings() {
  return usePmoMutation<PmoGovernanceSettingsState, { settings: PmoGovernanceSettings; reason: string; version?: number }>((body) =>
    api.put("/pmo-features/governance/settings", { body }),
  );
}

/** Initiation stakeholder/configuration/change context (INIT-04 part):
 * compute-only assessment with relations, declared triggers/automation
 * under the stored settings, approval evaluation and a PMO Dashboard
 * payload. AI may draft the proposal for the signed-in user within
 * that user's own permissions; it never approves, releases or sends.
 * Nothing is written or sent by the assessment. */
export interface PmoInitiationContextInput {
  proposed_by_ai?: boolean;
  stakeholders: Array<{
    id: string; project_code: string; phase_code: string; name: string; role: string;
    influence: number; interest: number; owner_id: string;
    channel: "in-app" | "email" | "sms" | "whatsapp"; cadence: string;
    decision_rights: string[];
  }>;
  communications: Array<{
    id: string; project_code: string; stakeholder_ids: string[]; subject: string;
    channel: "in-app" | "email" | "sms" | "whatsapp";
    state: "planned" | "released"; released_by?: string;
    cadence?: "daily" | "weekly" | "monthly" | "on_event";
  }>;
  configuration_items: Array<{
    id: string; project_code: string; name: string; kind: string; version: number;
    state: "draft" | "approved" | "superseded"; owner_id: string;
    baseline_version: number; relations: string[]; approved_by?: string;
  }>;
  change: {
    id: string; project_code: string; title: string; justification: string;
    scope_in: string[]; scope_out: string[];
    impacts: Record<string, string>;
    configuration_item_ids: string[]; notify_stakeholder_ids: string[];
    requested_by: string; current_baseline_version: number;
    decision?: "approved" | "rejected"; decision_reason?: string;
  } | null;
}
export interface PmoInitiationContextResult {
  stakeholders: Array<Record<string, unknown> & { strategy: string }>;
  communicationsPlanned: number;
  configurationItemsChecked: number;
  changeAssessed: boolean;
  relations: {
    stakeholderIds: string[]; configurationItemIds: string[];
    changeConfigurationItemIds: string[]; changeNotifyStakeholderIds: string[];
  };
  automation: {
    triggersDeclared: string[]; triggersFired: string[];
    lockedGuards: { automationNeedsApprovedChange: true; requesterCannotApprove: true };
  };
  decision: {
    decision: "approved" | "rejected"; newBaselineVersion: number | null;
    previousBaselineVersion: number; triggersFired: string[]; decidedBy: string;
  } | null;
  ai: { proposedByAi: boolean; actorUserId: string | null; aiCanApprove: false; aiCanSend: false };
  dashboard: {
    projectCode: string | null; stakeholders: number;
    byStrategy: Record<string, number>;
    communications: { planned: number; released: number };
    configurationItems: Record<string, number>;
    change: {
      assessed: boolean; decision: "approved" | "rejected" | null;
      currentBaselineVersion: number | null; newBaselineVersion: number | null;
      triggersPending: string[]; approvalsNeeded: string[];
    };
  };
  writes: false;
  sends: false;
}
export function useAssessPmoInitiationContext() {
  return usePmoMutation<PmoInitiationContextResult, PmoInitiationContextInput>(
    (body) => api.post("/pmo-features/initiation/context-assess", { body }),
  );
}

/** Live initiation apply/release/undo: writes through the existing
 * stakeholder, communication, change and ai48 doors only. An AI
 * proposal applies as drafts only; release and decision need a real
 * approve grant and the requester never decides. */
interface PmoInitiationApplyInput extends PmoInitiationContextInput {
  portfolio_id: string;
  project_id?: string | null;
  board_id?: string | null;
  programme_id?: string | null;
  baseline_version_id?: string | null;
  change_kind?: "scope" | "schedule" | "cost" | "quality" | "other";
  release_communication_ids?: string[];
  reason: string;
  idempotency_key: string;
}
export interface PmoInitiationApplyResult {
  context_record_id: string;
  version: number;
  replayed: boolean;
  stakeholder_ids: Record<string, string>;
  communication_plan_id: string;
  communication_item_ids: Record<string, string>;
  configuration_record_ids: Record<string, string>;
  superseded_record_ids: string[];
  change_id: string | null;
  released_communication_ids: string[];
  undoable: boolean;
  writes: true;
  sends: boolean;
  assessed: PmoInitiationContextResult;
}
export function useApplyPmoInitiationContext() {
  return usePmoMutation<PmoInitiationApplyResult, PmoInitiationApplyInput>(
    (body) => api.post("/pmo-features/initiation/context-apply", { body }),
  );
}
export function useReleasePmoInitiationCommunication() {
  return usePmoMutation<
    { context_record_id: string; version: number; released_communication_ids: string[]; replayed: boolean },
    { context_record_id: string; communication_id: string; reason: string; idempotency_key: string }
  >((body) => api.post("/pmo-features/initiation/communications/release", { body }));
}
export function useUndoPmoInitiationContext() {
  return usePmoMutation<
    { context_record_id: string; version: number; undone: boolean },
    { id: string; reason: string }
  >(({ id, reason }) => api.post(`/pmo-features/initiation/context/${id}/undo`, { body: { reason } }));
}
