import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** PMO-02 (migration 9612): demand intake, weighted scoring, funding decisions and funding scenarios. */

export type PmoType = 'supportive' | 'controlling' | 'directive' | 'strategic';
type PmoDemandStatus = 'submitted' | 'scored' | 'accepted' | 'deferred' | 'rejected' | 'withdrawn';
export interface PmoScoringCriterion { code: string; label_en: string; label_ar: string | null; weight: number }
export interface PmoDemandSettings {
  pmo_type: PmoType;
  scoring_criteria: PmoScoringCriterion[];
  funding_ceiling: number | null;
  version: number;
}
interface PmoDemandScore { criterion_code: string; label_en: string; label_ar: string | null; weight: number; score: number; scored_by: string; scorer_name: string; scored_at: string }
export interface PmoDemand {
  id: string; code: string; title: string; description: string | null; site_id: string; site_name: string; region_id: number;
  requested_by: string; requester_name: string; requested_amount: number; status: PmoDemandStatus; total_score: number | null;
  scored_at: string | null; decided_by: string | null; decider_name: string | null; decided_at: string | null;
  decision_reason: string | null; decision_source: 'pmo_direct' | 'governance_quorum'; governance_decision_id: string | null;
  funding_amount: number | null; created_at: string; updated_at: string; row_version: number;
  scores?: PmoDemandScore[];
}
interface PmoFundingScenario {
  id: string; name: string; funding_level: number; note: string | null; is_active: boolean;
  created_by: string; creator_name: string; created_at: string; updated_at: string; row_version: number;
}
interface PmoScenarioLine {
  id: string; code: string; title: string; site_id: string; site_name: string; region_id: number; crews_in_region: number | null;
  requested_amount: number; status: PmoDemandStatus; total_score: number | null; funding_amount: number | null; included: boolean; committed: boolean;
}
interface PmoScenarioAllocation {
  id: string; name: string; funding_level: number; note: string | null; is_active: boolean; remaining: number; lines: PmoScenarioLine[];
}

function refresh(qc: ReturnType<typeof useQueryClient>, ...keys: string[]) {
  return () => { for (const k of keys) void qc.invalidateQueries({ queryKey: [k] }); };
}

export const usePmoDemandSettings = () =>
  useQuery({ queryKey: ['pmo-demand-settings'], queryFn: () => api.get<PmoDemandSettings>('/settings/pmo-demand') });
export const useSavePmoDemandSettings = () => {
  const qc = useQueryClient();
  return useMutation<PmoDemandSettings, ApiError, { version: number; body: { pmo_type: PmoType; scoring_criteria: PmoScoringCriterion[]; funding_ceiling: number | null; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/pmo-demand', { version, body }),
    onSettled: refresh(qc, 'pmo-demand-settings'),
  });
};

export const usePmoDemands = (status?: string) =>
  useQuery({ queryKey: ['pmo-demands', status ?? ''], queryFn: () => api.get<{ items: PmoDemand[] }>('/pmo-demands', { query: { status: status || undefined } }).then((r) => r.items) });
export const useMyPmoDemands = () =>
  useQuery({ queryKey: ['pmo-demands', 'mine'], queryFn: () => api.get<{ items: PmoDemand[] }>('/pmo-demands', { query: { mine: '1' } }).then((r) => r.items) });
export const usePmoDemand = (id: string, on = true) =>
  useQuery({ queryKey: ['pmo-demand', id], enabled: on && !!id, queryFn: () => api.get<PmoDemand>(`/pmo-demands/${id}`) });
export const useSubmitPmoDemand = () => {
  const qc = useQueryClient();
  return useMutation<PmoDemand, ApiError, { title: string; description?: string | null; site_id: string; requested_amount: number }>({
    mutationFn: (body) => api.post('/pmo-demands', { body }),
    onSettled: refresh(qc, 'pmo-demands'),
  });
};
export const useScorePmoDemand = () => {
  const qc = useQueryClient();
  return useMutation<PmoDemand, ApiError, { id: string; version: number; body: { scores: { criterion_code: string; score: number }[]; reason: string } }>({
    mutationFn: ({ id, version, body }) => api.post(`/pmo-demands/${id}/score`, { version, body }),
    onSettled: refresh(qc, 'pmo-demands', 'pmo-demand'),
  });
};
export const useDecidePmoDemand = () => {
  const qc = useQueryClient();
  return useMutation<PmoDemand, ApiError, { id: string; version: number; body: { decision: 'accept' | 'defer' | 'reject'; funding_amount?: number | null; reason: string; governance_decision_id?: string | null; project_manager_id?: string | null; project_type?: string | null; go_live_date?: string | null; portfolio_id?: string | null; funding_currency?: string | null } }>({
    mutationFn: ({ id, version, body }) => api.post(`/pmo-demands/${id}/decide`, { version, body }),
    onSettled: refresh(qc, 'pmo-demands', 'pmo-demand'),
  });
};
export const useWithdrawPmoDemand = () => {
  const qc = useQueryClient();
  return useMutation<PmoDemand, ApiError, { id: string; reason?: string }>({
    mutationFn: ({ id, reason }) => api.post(`/pmo-demands/${id}/withdraw`, { body: { reason } }),
    onSettled: refresh(qc, 'pmo-demands', 'pmo-demand'),
  });
};

export const usePmoFundingScenarios = () =>
  useQuery({ queryKey: ['pmo-funding-scenarios'], queryFn: () => api.get<{ items: PmoFundingScenario[] }>('/pmo-funding-scenarios').then((r) => r.items) });
export const usePmoFundingScenario = (id: string, on = true) =>
  useQuery({ queryKey: ['pmo-funding-scenario', id], enabled: on && !!id, queryFn: () => api.get<PmoScenarioAllocation>(`/pmo-funding-scenarios/${id}`) });
export const useSavePmoFundingScenario = () => {
  const qc = useQueryClient();
  return useMutation<PmoFundingScenario, ApiError, { version?: number; body: { id?: string | null; name: string; funding_level: number; note?: string | null; is_active?: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.post('/pmo-funding-scenarios', version === undefined ? { body } : { version, body }),
    onSettled: refresh(qc, 'pmo-funding-scenarios', 'pmo-funding-scenario'),
  });
};
