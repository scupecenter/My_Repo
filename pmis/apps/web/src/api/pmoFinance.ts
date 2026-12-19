import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** PMO-07 (0.15.9613, migration 9613): external funding, multi-currency, CapEx/OpEx, ledger reconciliation. */
export type PmoFinanceSetting = S["PmoFinanceSetting"];
export type PmoFinanceSettingInput = S["PmoFinanceSettingInput"];
export type PmoFundingSource = S["PmoFundingSource"];
export type PmoFundingList = S["PmoFundingList"];
export type PmoFundingInput = S["PmoFundingInput"];
export type PmoFundingUpdateInput = S["PmoFundingUpdateInput"];
export type PmoDisbursementInput = S["PmoDisbursementInput"];
export type PmoFxRate = S["PmoFxRate"];
export type PmoFxRateList = S["PmoFxRateList"];
export type PmoFxRateInput = S["PmoFxRateInput"];
export type PmoCostClass = S["PmoCostClass"];
export type PmoCostClassList = S["PmoCostClassList"];
export type PmoCostClassInput = S["PmoCostClassInput"];
export type PmoLedgerEntry = S["PmoLedgerEntry"];
export type PmoLedgerList = S["PmoLedgerList"];
export type PmoLedgerEntryInput = S["PmoLedgerEntryInput"];
export type PmoLedgerMatchInput = S["PmoLedgerMatchInput"];
export type PmoLedgerUnmatchInput = S["PmoLedgerUnmatchInput"];
export type PmoLedgerUnmatchResult = S["PmoLedgerUnmatchResult"];
export type PmoReconciliation = S["PmoFinanceReconciliation"];

export const PMO_FINANCE_CURRENCIES = ["LYD", "USD", "EUR", "GBP"] as const;
export const usePmoFinanceSettings = () =>
  useQuery({ queryKey: ["pmoFinanceSettings"], queryFn: () => api.get<PmoFinanceSetting>("/settings/pmo-finance") });

export function useSavePmoFinanceSettings() {
  const qc = useQueryClient();
  return useMutation<PmoFinanceSetting, ApiError, { version: number; body: PmoFinanceSettingInput }>({
    mutationFn: ({ version, body }) => api.put("/settings/pmo-finance", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoFinanceSettings"] }); },
  });
}

export const usePmoFunding = () =>
  useQuery({ queryKey: ["pmoFunding"], queryFn: () => api.get<PmoFundingList>("/pmo-finance/funding") });

export function useCreatePmoFunding() {
  const qc = useQueryClient();
  return useMutation<PmoFundingSource, ApiError, PmoFundingInput>({
    mutationFn: (body) => api.post("/pmo-finance/funding", { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoFunding"] }); },
  });
}

export function useUpdatePmoFunding() {
  const qc = useQueryClient();
  return useMutation<PmoFundingSource, ApiError, { id: string; body: PmoFundingUpdateInput }>({
    mutationFn: ({ id, body }) => api.put(`/pmo-finance/funding/${id}`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoFunding"] }); },
  });
}

export function useAddPmoDisbursement() {
  const qc = useQueryClient();
  return useMutation<PmoFundingSource, ApiError, { id: string; body: PmoDisbursementInput }>({
    mutationFn: ({ id, body }) => api.post(`/pmo-finance/funding/${id}/disbursements`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoFunding"] }); },
  });
}

export const usePmoFxRates = () =>
  useQuery({ queryKey: ["pmoFxRates"], queryFn: () => api.get<PmoFxRateList>("/pmo-finance/fx-rates") });

export function useUpsertPmoFxRate() {
  const qc = useQueryClient();
  return useMutation<PmoFxRate, ApiError, PmoFxRateInput>({
    mutationFn: (body) => api.post("/pmo-finance/fx-rates", { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoFxRates"] }); },
  });
}

export const usePmoCostClasses = () =>
  useQuery({ queryKey: ["pmoCostClasses"], queryFn: () => api.get<PmoCostClassList>("/pmo-finance/cost-classes") });

export function useSetPmoCostClass() {
  const qc = useQueryClient();
  return useMutation<PmoCostClass | null, ApiError, PmoCostClassInput>({
    mutationFn: (body) => api.post("/pmo-finance/cost-classes", { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoCostClasses"] }); void qc.invalidateQueries({ queryKey: ["finance-hub", "budget"] }); },
  });
}

export const usePmoLedger = (status?: string) =>
  useQuery({ queryKey: ["pmoLedger", status ?? null], queryFn: () => api.get<PmoLedgerList>(`/pmo-finance/ledger${status ? `?status=${status}` : ""}`) });

export function useAddPmoLedgerEntry() {
  const qc = useQueryClient();
  return useMutation<PmoLedgerEntry, ApiError, PmoLedgerEntryInput>({
    mutationFn: (body) => api.post("/pmo-finance/ledger/entries", { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoLedger"] }); void qc.invalidateQueries({ queryKey: ["pmoReconciliation"] }); },
  });
}

export function useMatchPmoLedgerEntry() {
  const qc = useQueryClient();
  return useMutation<PmoLedgerEntry, ApiError, { entryId: string; body: PmoLedgerMatchInput }>({
    mutationFn: ({ entryId, body }) => api.post(`/pmo-finance/ledger/entries/${entryId}/matches`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoLedger"] }); void qc.invalidateQueries({ queryKey: ["pmoReconciliation"] }); },
  });
}

export function useUnmatchPmoLedgerMatch() {
  const qc = useQueryClient();
  return useMutation<PmoLedgerUnmatchResult, ApiError, { matchId: string; body: PmoLedgerUnmatchInput }>({
    mutationFn: ({ matchId, body }) => api.post(`/pmo-finance/ledger/matches/${matchId}/unmatch`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoLedger"] }); void qc.invalidateQueries({ queryKey: ["pmoReconciliation"] }); },
  });
}

export const usePmoReconciliation = (asOf?: string) =>
  useQuery({ queryKey: ["pmoReconciliation", asOf ?? null], queryFn: () => api.get<PmoReconciliation>(`/pmo-finance/ledger/reconciliation${asOf ? `?as_of=${asOf}` : ""}`) });

/**
 * Central Financial Hub of the PMO (database contract 12323_pmo_financial_hub.sql, literally):
 * an allocation caps one project against one funding source, and only a user holding an
 * active FINANCIAL_ADVISOR assignment gives expense money out of an allocation, within the
 * allocation cap and the funding source balance. Settings, data entry and activation only:
 * the advisor position is assigned in Settings > Screens > Finance hub, allocations and
 * giving are entered on the Finance hub page, and every write needs a reason and is audited.
 * Every ceiling and the advisor rule are enforced by the server, never by this client.
 */
export interface PmoHubAllocation {
  id: string;
  funding_source_id: string;
  funding_source_name: string;
  project_id: string;
  currency: string;
  allocated_amount: number;
  given: number;
  remaining: number;
  disbursements: number;
  status: "active" | "closed";
  reason: string;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
}
export interface PmoHubDisbursement {
  id: string;
  allocation_id: string;
  funding_source_id: string;
  project_id: string;
  amount: number;
  currency: string;
  advance_ref: string | null;
  invoice_ref: string | null;
  given_by: string;
  allocation: PmoHubAllocation;
  source_received: number;
  source_given: number;
  source_balance: number;
}
export interface PmoHubProjectReport {
  project_id: string;
  currency: string;
  allocated: number;
  given: number;
  remaining: number;
  allocations: number;
  disbursements: number;
}
export interface PmoHubCurrencyTotal {
  currency: string;
  allocated: number;
  given: number;
  remaining: number;
  projects: number;
  allocations: number;
  disbursements: number;
}
export interface PmoHubSourceReport {
  id: string;
  name: string;
  currency: string;
  status: string;
  committed_amount: number;
  /** Null when a received amount has no rate into the source currency (rates_missing). */
  received: number | null;
  allocated: number;
  given: number;
  balance: number | null;
  rates_missing: boolean;
}
export interface PmoHubReport {
  is_advisor: boolean;
  can_disburse: boolean;
  can_edit: boolean;
  projects: PmoHubProjectReport[];
  totals: PmoHubCurrencyTotal[];
  sources: PmoHubSourceReport[];
  allocations: PmoHubAllocation[];
}
export interface PmoHubAdvisorAssignment {
  assignment_id: string;
  user_id: string;
  valid_from: string;
  valid_to: string | null;
  active: boolean;
}
export interface PmoHubAdvisor {
  role: { id: string; code: string; name_en: string; name_ar: string; is_active: boolean } | null;
  is_advisor: boolean;
  can_assign: boolean;
  advisors: PmoHubAdvisorAssignment[];
}
export interface PmoHubAdvisorAssignResult {
  assignment_id: string;
  user_id: string;
  role_id: string;
  role_code: string;
  advisors: PmoHubAdvisor;
}
export interface PmoHubAllocationInput {
  reason: string;
  funding_source_id: string;
  project_id: string;
  currency: string;
  allocated_amount: number;
}
/** A null `allocated_amount` or `status` keeps the current value. */
export interface PmoHubAllocationUpdateInput {
  reason: string;
  allocated_amount?: number | null;
  status?: "active" | "closed" | null;
}
export interface PmoHubDisburseInput {
  reason: string;
  amount: number;
  currency: string;
  advance_ref?: string | null;
  invoice_ref?: string | null;
}
export interface PmoHubAdvisorAssignInput {
  reason: string;
  user_id: string;
  all_regions: boolean;
  region_ids: number[];
  all_modules: boolean;
  module_keys: string[];
}

export const usePmoHubReport = () =>
  useQuery({ queryKey: ["pmoHubReport"], queryFn: () => api.get<PmoHubReport>("/pmo-finance/hub/report") });

/** Set an allocation cap for one project against one funding source (advisor or admin). */
export function useCreatePmoHubAllocation() {
  const qc = useQueryClient();
  return useMutation<PmoHubAllocation, ApiError, PmoHubAllocationInput>({
    mutationFn: (body) => api.post("/pmo-finance/hub/allocations", { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoHubReport"] }); },
  });
}

/** Change an allocation cap, or close / reopen it; null keeps the current value. */
export function useUpdatePmoHubAllocation() {
  const qc = useQueryClient();
  return useMutation<PmoHubAllocation, ApiError, { id: string; body: PmoHubAllocationUpdateInput }>({
    mutationFn: ({ id, body }) => api.patch(`/pmo-finance/hub/allocations/${id}`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoHubReport"] }); },
  });
}

/** Give expense money out of an allocation; only the Financial Advisor may do this. */
export function useDisbursePmoHubAllocation() {
  const qc = useQueryClient();
  return useMutation<PmoHubDisbursement, ApiError, { id: string; body: PmoHubDisburseInput }>({
    mutationFn: ({ id, body }) => api.post(`/pmo-finance/hub/allocations/${id}/disburse`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["pmoHubReport"] }); },
  });
}

export const usePmoHubAdvisor = () =>
  useQuery({ queryKey: ["pmoHubAdvisor"], queryFn: () => api.get<PmoHubAdvisor>("/pmo-finance/hub/advisor") });

/** Assign the FINANCIAL_ADVISOR position with an explicitly named scope (admin only). */
export function useAssignPmoHubAdvisor() {
  const qc = useQueryClient();
  return useMutation<PmoHubAdvisorAssignResult, ApiError, PmoHubAdvisorAssignInput>({
    mutationFn: (body) => api.put("/pmo-finance/hub/advisor", { body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["pmoHubAdvisor"] });
      void qc.invalidateQueries({ queryKey: ["pmoHubReport"] });
    },
  });
}
