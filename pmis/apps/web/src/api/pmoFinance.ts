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
export type PmoLedgerMatch = S["PmoLedgerMatch"];
export type PmoLedgerEntry = S["PmoLedgerEntry"];
export type PmoLedgerList = S["PmoLedgerList"];
export type PmoLedgerEntryInput = S["PmoLedgerEntryInput"];
export type PmoLedgerMatchInput = S["PmoLedgerMatchInput"];
export type PmoLedgerUnmatchInput = S["PmoLedgerUnmatchInput"];
export type PmoLedgerUnmatchResult = S["PmoLedgerUnmatchResult"];
export type PmoReconciliation = S["PmoReconciliation"];

export const PMO_FINANCE_CURRENCIES = ["LYD", "USD", "EUR", "GBP"] as const;
export const PMO_LEDGER_STATUSES = ["matched", "partial", "unmatched"] as const;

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
