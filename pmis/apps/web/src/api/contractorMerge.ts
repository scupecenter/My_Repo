import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

/** Contract 0.15.3151 (migration 8460): merge a duplicate contractor into the one that stays (Settings > Imports). Same door and setting as the site merge. */
export type ContractorMergePreview = components['schemas']['ContractorMergePreview'];
export type ContractorMergeResult = components['schemas']['ContractorMergeResult'];
export type ContractorMergeLog = components['schemas']['ContractorMergeLog'];
export type ContractorMergeAccess = components['schemas']['ContractorMergeAccess'];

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

/** 0.15.8462: who may merge contractors (imports.merge_contractors, off by default). Every signed-in user reads it; the System Admin changes it with a reason. */
export const useContractorMergeAccess = () => useQuery({ queryKey: ['contractor-merge-access'], retry: false, queryFn: () => api.get<ContractorMergeAccess>('/settings/contractor-merge/access') });
export const useSetContractorMergeAccess = () => {
  const qc = useQueryClient();
  return useMutation<ContractorMergeAccess, ApiError, { version: number; templates_owner: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/contractor-merge/access', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['contractor-merge-access'] }); void qc.invalidateQueries({ queryKey: ['contractor-merge-log'] }); },
  });
};
