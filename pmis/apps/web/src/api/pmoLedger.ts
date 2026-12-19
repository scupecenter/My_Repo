import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

export interface PmoLedgerStatus {
  settings: { enabled: boolean; require_request: boolean; allow_over_limit: boolean };
  accounts: { account_id: string; kind: string; code: string; name: string; currency: string | null; active: boolean; balance: string }[];
  open_by_project?: { project_id: string; kind: string; code: string; currency: string | null; open_amount: string; remaining: string }[];
  recent_entries?: unknown[];
  project_report: { project_id: string; kind: string; code: string; currency: string | null; limit_amount: string; allocated_out: string; returned: string; remaining: string }[];
}
export const usePmoLedger = () =>
  useQuery({ queryKey: ['pmo-ledger'], queryFn: () => api.get<PmoLedgerStatus>('/pmo-ledger/status') });
function useLedgerMutation<T>(path: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (body: T) => api.post<unknown>(path, { body }), onSuccess: () => qc.invalidateQueries({ queryKey: ['pmo-ledger'] }) });
}
export const useSavePmoLedgerSettings = () => useLedgerMutation<{ reason: string; settings: unknown }>('/pmo-ledger/settings');
export const useCreatePmoAccount = () => useLedgerMutation<{ kind: string; code: string; name: string; currency: string | null }>('/pmo-ledger/accounts');
export const useSetPmoAllocation = () => useLedgerMutation<{ account_id: string; project_id: string; limit_amount: number; reason: string }>('/pmo-ledger/allocations');
export const useAddPmoEntry = () => useLedgerMutation<Record<string, unknown>>('/pmo-ledger/entries');
