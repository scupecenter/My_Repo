import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

/** Contract 0.15.1642 (migration 1642): merge a duplicate contractor into the one that stays (Settings > Imports). Same door and setting as the site merge. */
export type ContractorMergePreview = components['schemas']['ContractorMergePreview'];
export type ContractorMergeResult = components['schemas']['ContractorMergeResult'];
export type ContractorMergeLog = components['schemas']['ContractorMergeLog'];

export const useContractorMergePreview = (keep: string, duplicate: string) =>
  useQuery({ queryKey: ['contractor-merge', keep, duplicate], enabled: !!keep && !!duplicate, retry: false,
    queryFn: () => api.get<ContractorMergePreview>('/settings/contractor-merge/preview', { query: { keep, duplicate } }) });
export const useContractorMerge = () => {
  const qc = useQueryClient();
  return useMutation<ContractorMergeResult, ApiError, { keep: string; duplicate: string; reason: string }>({
    mutationFn: (body) => api.post('/settings/contractor-merge', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['contractor-merge'] }); void qc.invalidateQueries({ queryKey: ['import-aliases'] }); },
  });
};
export const useContractorMergeLog = (enabled: boolean) => useQuery({ queryKey: ['contractor-merge-log'], retry: false, enabled, queryFn: () => api.get<ContractorMergeLog>('/settings/contractor-merge/log') });
