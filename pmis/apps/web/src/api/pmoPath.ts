import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** PMO bundle J-2 (migrations 9670-9677): the path and automation surface (demand path, gate delivery, automation registry, ticks, governance, approval areas, path settings). */
export type PmoPathSettings = S["PmoPathSettings"];
export type PmoPathSettingsSave = S["PmoPathSettingsSave"];
export type PmoPathMetrics = S["PmoPathMetrics"];
export type PmoDemandProject = S["PmoDemandProject"];
export type PmoIntakeCapacity = S["PmoIntakeCapacity"];
export type PmoDedupeCheck = S["PmoDedupeCheck"];
export type PmoFundingQuorum = S["PmoFundingQuorum"];
export type PmoGateDecision = S["PmoGateDecision"];
export type PmoGateNotify = S["PmoGateNotify"];
export type PmoGateExecution = S["PmoGateExecution"];
export type PmoGateDeliveries = S["PmoGateDeliveries"];
export type PmoGateDue = S["PmoGateDue"];
export type PmoGateDueRow = S["PmoGateDueRow"];
export type PmoAutomationKind = S["PmoAutomationKind"];
export type PmoAutomationEmit = S["PmoAutomationEmit"];
export type PmoAutomationFlows = S["PmoAutomationFlows"];
export type PmoAutomationFlow = S["PmoAutomationFlow"];
export type PmoTicks = S["PmoTicks"];
export type PmoPortfolioReviews = S["PmoPortfolioReviews"];
export type PmoPortfolioReview = S["PmoPortfolioReview"];
export type PmoPortfolioReviewDecideInput = S["PmoPortfolioReviewDecideInput"];
export type PmoTickRun = S["PmoTickRun"];
export type PmoTickRunAll = S["PmoTickRunAll"];
export type PmoGovernanceTypes = S["PmoGovernanceTypes"];
export type PmoGovernanceRoute = S["PmoGovernanceRoute"];
export type PmoPortfolioBoard = S["PmoPortfolioBoard"];
export type PmoBoardMember = S["PmoBoardMember"];
export type PmoMaturity = S["PmoMaturity"];
export type PmoMaturityAssessment = S["PmoMaturityAssessment"];
export type PmoApprovalAreas = S["PmoApprovalAreas"];
export type PmoSettlements = S["PmoSettlements"];
export type PmoSettlement = S["PmoSettlement"];
export type PmoReconciliationRuns = S["PmoReconciliationRuns"];
export type PmoDemandAcceptInput = S["PmoDemandAcceptInput"];
export type PmoAutomationRegisterInput = S["PmoAutomationRegisterInput"];
export type PmoAutomationEmitInput = S["PmoAutomationEmitInput"];
export type PmoGateDueInput = S["PmoGateDueInput"];
export type PmoBoardSaveInput = S["PmoBoardSaveInput"];
export type PmoMaturityAssessInput = S["PmoMaturityAssessInput"];
export type PmoSettlementSettleInput = S["PmoSettlementSettleInput"];
export type PmoReasonInput = S["PmoReasonInput"];
export type PmoEnableInput = S["PmoEnableInput"];
export type PmoPathSettingsPutInput = S["PmoPathSettingsPutInput"];

const KEY = "pmoPath";

export const usePmoPathSettings = () =>
  useQuery({ queryKey: [KEY, "settings"], queryFn: () => api.get<PmoPathSettings>("/settings/pmo-path") });

export const usePmoPathMetrics = () =>
  useQuery({ queryKey: [KEY, "metrics"], queryFn: () => api.get<PmoPathMetrics>("/pmo/path/metrics") });

export const usePmoTicks = () =>
  useQuery({ queryKey: [KEY, "ticks"], queryFn: () => api.get<PmoTicks>("/pmo/ticks") });

export const usePmoAutomationKinds = () =>
  useQuery({ queryKey: [KEY, "automation-kinds"], queryFn: () => api.get<PmoAutomationKind[]>("/pmo/automation/kinds") });

export const usePmoAutomationFlows = () =>
  useQuery({ queryKey: [KEY, "automation-flows"], queryFn: () => api.get<PmoAutomationFlows>("/pmo/automation/flows") });

export const usePmoGovernanceTypes = () =>
  useQuery({ queryKey: [KEY, "governance-types"], queryFn: () => api.get<PmoGovernanceTypes>("/pmo/governance/types") });

export const usePmoApprovalAreas = () =>
  useQuery({ queryKey: [KEY, "approval-areas"], queryFn: () => api.get<PmoApprovalAreas>("/pmo/approval-areas") });

export const usePmoSettlements = () =>
  useQuery({ queryKey: [KEY, "settlements"], queryFn: () => api.get<PmoSettlements>("/pmo/settlements") });

export const usePmoPortfolioReviews = () =>
  useQuery({ queryKey: [KEY, "portfolio-reviews"], queryFn: () => api.get<PmoPortfolioReviews>("/pmo/portfolio-reviews") });

export const usePmoGateDue = () =>
  useQuery({ queryKey: [KEY, "gate-due"], queryFn: () => api.get<PmoGateDue>("/pmo/gate-due") });

export const usePmoReconciliationRuns = () =>
  useQuery({ queryKey: [KEY, "reconciliation-runs"], queryFn: () => api.get<PmoReconciliationRuns>("/pmo/reconciliation-runs") });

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

export function useSavePmoPathSettings(version: number) {
  return usePmoMutation<PmoPathSettingsSave, PmoPathSettingsPutInput>((body) =>
    api.put("/settings/pmo-path", { body, version }),
  );
}

export function useAcceptPmoDemand(demandId: string, version: number) {
  return usePmoMutation<PmoDemandProject, PmoDemandAcceptInput>((body) =>
    api.post(`/pmo/demands/${demandId}/accept`, { body, version }),
  );
}

export function useDrainPmoProjects() {
  return usePmoMutation<{ drained: number; still_queued: number }, Record<string, never>>(() =>
    api.post("/pmo/demands/project-drain", { body: {} }),
  );
}

export function useNotifyPmoGateDecision(decisionId: string) {
  return usePmoMutation<PmoGateNotify, Record<string, never>>(() =>
    api.post(`/pmo/gate-decisions/${decisionId}/notify`, { body: {} }),
  );
}

export function useCompletePmoGateExecution(decisionId: string) {
  return usePmoMutation<PmoGateExecution, PmoReasonInput>((body) =>
    api.post(`/pmo/gate-decisions/${decisionId}/execution-complete`, { body }),
  );
}

export function useSavePmoGateDue() {
  return usePmoMutation<PmoGateDueRow, PmoGateDueInput>((body) => api.post("/pmo/gate-due", { body }));
}

export function useRegisterPmoAutomationFlow() {
  return usePmoMutation<PmoAutomationFlow, PmoAutomationRegisterInput>((body) =>
    api.post("/pmo/automation/flows", { body }),
  );
}

export function useSetPmoAutomationFlowEnabled(flowId: string) {
  return usePmoMutation<{ id: string; code: string; enabled: boolean; version: number }, PmoEnableInput>((body) =>
    api.post(`/pmo/automation/flows/${flowId}/enable`, { body }),
  );
}

export function useEmitPmoAutomation() {
  return usePmoMutation<PmoAutomationEmit, PmoAutomationEmitInput>((body) => api.post("/pmo/automation/emit", { body }));
}

export function useDecidePmoPortfolioReview(id: string) {
  return usePmoMutation<PmoPortfolioReview, PmoPortfolioReviewDecideInput>((body) =>
    api.post(`/pmo/portfolio-reviews/${id}/decide`, { body }),
  );
}

export function useRunPmoTicks() {
  return usePmoMutation<PmoTickRunAll, Record<string, never>>(() => api.post("/pmo/ticks/run-all", { body: {} }));
}

export function useRunPmoTick(code: string) {
  return usePmoMutation<PmoTickRun, Record<string, never>>(() => api.post(`/pmo/ticks/${code}/run`, { body: {} }));
}

export function useSetPmoTickEnabled(code: string) {
  return usePmoMutation<{ code: string; enabled: boolean }, PmoEnableInput>((body) => api.post(`/pmo/ticks/${code}/enable`, { body }));
}

export function useSavePmoBoardMember(portfolioId: string) {
  return usePmoMutation<PmoBoardMember, PmoBoardSaveInput>((body) =>
    api.post(`/pmo/portfolios/${portfolioId}/board`, { body }),
  );
}

export function useRemovePmoBoardMember(portfolioId: string) {
  return usePmoMutation<{ portfolio_id: string; user_id: string; removed: boolean }, PmoReasonInput & { user_id: string }>((body) =>
    api.post(`/pmo/portfolios/${portfolioId}/board/remove`, { body }),
  );
}

export function useAssessPmoMaturity() {
  return usePmoMutation<PmoMaturityAssessment, PmoMaturityAssessInput>((body) => api.post("/pmo/maturity/assess", { body }));
}

export function useSettlePmoSettlement(settlementId: string) {
  return usePmoMutation<PmoSettlement, PmoSettlementSettleInput>((body) =>
    api.post(`/pmo/settlements/${settlementId}/settle`, { body }),
  );
}
