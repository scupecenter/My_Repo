import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { FinanceBudgetReport, FinanceBudgets, FinanceBudgetsSetting, FinanceRates, FinanceRatesSetting } from './types';
import type { components } from './schema';
import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.361 (migration 0406): the Finance hub landing page. */
export type FinanceHubSummary = components['schemas']['FinanceHubSummary'];
export type UiFinanceHub = components['schemas']['UiFinanceHub'];
export type FinanceWidget = keyof UiFinanceHub['widgets'];

export const FINANCE_WIDGETS: readonly FinanceWidget[] = ['advances', 'invoices', 'controls', 'cost', 'quick_links', 'templates', 'outstanding'];
export type FinanceControls = components['schemas']['FinanceControls'];

/** The look before anything is saved (the seed of migration 0406, the widget outstanding of migration 0816). */
export const FINANCE_HUB_SEED: UiFinanceHub = {
  widgets: { advances: true, invoices: true, controls: true, cost: true, quick_links: true, templates: true, outstanding: true },
  cost_budget: {},
  settle_warn_days: 30,
  aging_days: [30, 60],
  match_tolerance_pct: 5,
  block_payment: false,
};

/** The Finance hub setting (Settings > Screens > Finance hub), complete. */
export function useFinanceHubSettings(): UiFinanceHub {
  const d = useUiFeatures().finance_hub as Partial<UiFinanceHub> | undefined;
  return { ...FINANCE_HUB_SEED, ...d, widgets: { ...FINANCE_HUB_SEED.widgets, ...d?.widgets } };
}

/** GET /finance-hub/summary: the read-only register cards. Polled lightly while the page is open. */
export const useFinanceHubSummary = (enabled = true) =>
  useQuery({ queryKey: ['finance-hub', 'summary'], enabled, staleTime: 15_000, refetchInterval: 60_000, refetchIntervalInBackground: false, queryFn: () => api.get<FinanceHubSummary>('/finance-hub/summary') });

/** GET /finance-hub/controls (contract 0.15.1065): 3-way match, duplicate invoices and custody per person, read only. */
/** GET /finance-hub/orders (contract 0.15.1066): budget, committed, invoiced and advances per order, read only. */
export type FinanceOrders = components['schemas']['FinanceOrders'];
export const useFinanceOrders = (enabled = true) =>
  useQuery({ queryKey: ['finance-hub', 'orders'], enabled, staleTime: 15_000, queryFn: () => api.get<FinanceOrders | null>('/finance-hub/orders') });

export const useFinanceControls = (enabled = true) =>
  useQuery({ queryKey: ['finance-hub', 'controls'], enabled, staleTime: 15_000, queryFn: () => api.get<FinanceControls>('/finance-hub/controls') });
/** GET /finance-hub/budget (0.15.673): planned against actual cost per site and per contractor. */
export const useFinanceBudget = (enabled = true) =>
  useQuery({ queryKey: ['finance-hub', 'budget'], enabled, staleTime: 15_000, retry: false, queryFn: () => api.get<FinanceBudgetReport>('/finance-hub/budget') });
export const useFinanceBudgets = () => useQuery({ queryKey: ['financeBudgets'], queryFn: () => api.get<FinanceBudgetsSetting>('/settings/finance-budgets') });
export const useSetFinanceBudgets = () => {
  const qc = useQueryClient();
  return useMutation<FinanceBudgetsSetting, ApiError, { version: number; body: { reason: string; budgets: FinanceBudgets } }>({
    mutationFn: ({ version, body }) => api.put('/settings/finance-budgets', { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['financeBudgets'] }); void qc.invalidateQueries({ queryKey: ['finance-hub'] }); },
  });
};

/** 1840: the hourly rate per role (Settings, Finance hub). */
export const useFinanceRates = () => useQuery({ queryKey: ['financeRates'], retry: false, queryFn: () => api.get<FinanceRatesSetting>('/settings/finance-rates') });
export const useSetFinanceRates = () => {
  const qc = useQueryClient();
  return useMutation<FinanceRatesSetting, ApiError, { version: number; body: { reason: string; rates: FinanceRates } }>({
    mutationFn: ({ version, body }) => api.put('/settings/finance-rates', { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['financeRates'] }); void qc.invalidateQueries({ queryKey: ['finance-hub'] }); },
  });
};
/** The outstanding-advances money tile (0.15.1004, B4): open advances per custodian and site, read only. */
export type FinanceHubOutstanding = components['schemas']['FinanceHubOutstanding'];

/** GET /finance-hub/outstanding: the money-in-the-field tile. Polled lightly while the page is open. */
export const useFinanceHubOutstanding = (enabled = true) =>
  useQuery({ queryKey: ['finance-hub', 'outstanding'], enabled, staleTime: 15_000, refetchInterval: 60_000, refetchIntervalInBackground: false, queryFn: () => api.get<FinanceHubOutstanding>('/finance-hub/outstanding') });
