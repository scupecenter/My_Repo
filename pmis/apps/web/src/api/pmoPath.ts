import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import { useKeyedMutation } from "./pmoMutation";
import type { components } from "./schema";

type S = components["schemas"];

/** PMO bundle J-2 (migrations 9670-9677): the path and automation surface (demand path, gate delivery, automation registry, ticks, governance, approval areas, path settings). */
export type PmoPathSettings = S["PmoPathSettings"];
type PmoPathSettingsSave = S["PmoPathSettingsSave"];
type PmoPathMetrics = S["PmoPathMetrics"];
type PmoGateDue = S["PmoGateDue"];
type PmoAutomationKind = S["PmoAutomationKind"];
type PmoAutomationFlows = S["PmoAutomationFlows"];
type PmoAutomationFlow = S["PmoAutomationFlow"];
type PmoTicks = S["PmoTicks"];
type PmoPortfolioReviews = S["PmoPortfolioReviews"];
type PmoPortfolioReview = S["PmoPortfolioReview"];
type PmoPortfolioReviewDecideInput = S["PmoPortfolioReviewDecideInput"];
type PmoTickRun = S["PmoTickRun"];
type PmoTickRunAll = S["PmoTickRunAll"];
type PmoGovernanceTypes = S["PmoGovernanceTypes"];
type PmoApprovalAreas = S["PmoApprovalAreas"];
type PmoSettlements = S["PmoSettlements"];
type PmoSettlement = S["PmoSettlement"];
type PmoAutomationRegisterInput = S["PmoAutomationRegisterInput"];
type PmoSettlementSettleInput = S["PmoSettlementSettleInput"];
type PmoEnableInput = S["PmoEnableInput"];
type PmoPathSettingsPutInput = S["PmoPathSettingsPutInput"];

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

function usePmoMutation<T, V>(fn: (v: V) => Promise<T>, keys: string[][] = []) {
  return useKeyedMutation(KEY, fn, keys);
}

export function useSavePmoPathSettings(version: number) {
  return usePmoMutation<PmoPathSettingsSave, PmoPathSettingsPutInput>((body) =>
    api.put("/settings/pmo-path", { body, version }),
  );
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
  return usePmoMutation<{ code: string; enabled: boolean; job_active: boolean; job_activated: boolean }, PmoEnableInput>((body) => api.post(`/pmo/ticks/${code}/enable`, { body }));
}

export function useSetPmoTicksJobEnabled() {
  return usePmoMutation<{ job_code: string; job_active: boolean; enabled_ticks: number }, PmoEnableInput>((body) => api.post("/pmo/ticks/job/enable", { body }));
}

export function useSettlePmoSettlement(settlementId: string) {
  return usePmoMutation<PmoSettlement, PmoSettlementSettleInput>((body) =>
    api.post(`/pmo/settlements/${settlementId}/settle`, { body }),
  );
}
