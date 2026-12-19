import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/**
 * Settings-completeness audit P15 gap #13 (migration 9637), integrated into #3898: storage driver change
 * requests. Settings > Data > Storage is the only S3 source; this screen shows the effective driver and
 * files validated change requests for the governed switch. No keys are ever sent or received: the status
 * carries only set-or-not-set flags.
 */
export interface StorageDriverStatus {
  driver: 'local' | 's3';
  variant: 'local' | 'minio' | 'aws-s3' | 's3-compatible';
  endpoint: string | null;
  bucket: string | null;
  region: string | null;
  local_dir: string;
  access_key_set: boolean;
  secret_key_set: boolean;
  configured_from: 'settings' | 'local';
  switchable_at_runtime: boolean;
  valid: boolean;
  problems: { path: string; message: string }[];
}

export interface StorageDriverRequest {
  id: string;
  requested_driver: 'local' | 's3';
  endpoint: string | null;
  bucket: string | null;
  region: string | null;
  local_dir: string | null;
  reason: string;
  status: 'pending' | 'applied' | 'withdrawn';
  created_at: string;
  requested_by: string;
  requester_name: string;
  decided_by: string | null;
  decider_name: string | null;
  decided_at: string | null;
  decision_reason: string | null;
  applied_by: string | null;
  applier_name: string | null;
  applied_at: string | null;
  row_version: number;
}

export interface StorageDriverRequestInput {
  driver: 'local' | 's3';
  endpoint?: string | null;
  bucket?: string | null;
  region?: string | null;
  local_dir?: string | null;
  reason: string;
}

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
