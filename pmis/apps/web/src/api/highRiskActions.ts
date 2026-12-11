import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { HighRiskAction, RiskLevel } from '@/lib/highRiskActions';

/** C2-8: the central registry of high-risk actions (GET/PUT /settings/high-risk-actions). */
export const useHighRiskActions = () =>
  useQuery({ queryKey: ['high-risk-actions'], queryFn: () => api.get<HighRiskAction[]>('/settings/high-risk-actions') });

export interface HighRiskActionSave {
  action_key: string;
  risk_level: RiskLevel;
  countdown_seconds?: number;
  confirm_required?: boolean;
  reason_required?: boolean;
  step_up_required?: boolean;
  title_en: string;
  title_ar: string;
  reason: string;
}

const refresh = (qc: QueryClient) => void qc.invalidateQueries({ queryKey: ['high-risk-actions'] });

export const useSaveHighRiskAction = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, HighRiskActionSave>({
    mutationFn: (body) => api.put('/settings/high-risk-actions', { body }),
    onSettled: () => refresh(qc),
  });
};

export const useDeleteHighRiskAction = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { action_key: string; reason: string }>({
    mutationFn: ({ action_key, reason }) => api.del(`/settings/high-risk-actions/${action_key}`, { query: { reason } }),
    onSettled: () => refresh(qc),
  });
};
