import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

/**
 * Settings-completeness audit P15 gap #13 (migration 9637), integrated into #3898: storage driver change
 * requests. Settings > Data > Storage is the only S3 source; this screen shows the effective driver and
 * files validated change requests for the governed switch. No keys are ever sent or received: the status
 * carries only set-or-not-set flags. Types come from the generated OpenAPI schema (single source).
 */
export type StorageDriverStatus = components['schemas']['StorageDriverStatus'];
export type StorageDriverRequest = components['schemas']['StorageDriverRequest'];
export type StorageDriverRequestInput = components['schemas']['StorageDriverRequestInput'];

export const useStorageDriver = () =>
  useQuery({ queryKey: ['storageDriver'], queryFn: () => api.get<StorageDriverStatus>('/settings/storage-driver') });

export const useStorageDriverRequests = () =>
  useQuery({ queryKey: ['storageDriverRequests'], queryFn: () => api.get<StorageDriverRequest[]>('/settings/storage-driver/requests') });

export function useCreateStorageDriverRequest() {
  const qc = useQueryClient();
  return useMutation<{ id: string }, ApiError, StorageDriverRequestInput>({
    mutationFn: (body) => api.post('/settings/storage-driver/requests', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['storageDriverRequests'] }); },
  });
}

export function useWithdrawStorageDriverRequest() {
  const qc = useQueryClient();
  return useMutation<{ ok: true }, ApiError, { id: string; reason?: string }>({
    mutationFn: ({ id, reason }) => api.post(`/settings/storage-driver/requests/${id}/withdraw`, { body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['storageDriverRequests'] }); },
  });
}

export function useMarkStorageDriverApplied() {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string; row_version: number }, ApiError, { id: string; version: number; reason: string }>({
    mutationFn: ({ id, version, reason }) => api.post(`/settings/storage-driver/requests/${id}/mark-applied`, { version, body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['storageDriverRequests'] }); },
  });
}
