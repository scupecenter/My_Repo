import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type RecycleBin = S['RecycleBin'];
export type RecycleBinItem = RecycleBin['items'][number];

/** 0.15.98: the recycle bin of voided register records (System Admin only). */
export const useRecycleBin = () => useQuery({ queryKey: ['recycleBin'], queryFn: () => api.get<RecycleBin>('/recycle-bin') });

/** 0.15.1451: the withdrawn document files in the bin (read only; a restore door is a later step). */
export type RecycleBinDocuments = S['RecycleBinDocuments'];
export const useRecycleBinDocuments = () => useQuery({ queryKey: ['recycleBin', 'documents'], queryFn: () => api.get<RecycleBinDocuments>('/recycle-bin/documents') });

/** 0.15.1486: the recently removed index (read only). */
export type RecycleBinRemoved = S['RecycleBinRemoved'];
export const useRecycleBinRemoved = () => useQuery({ queryKey: ['recycleBin', 'removed'], queryFn: () => api.get<RecycleBinRemoved>('/recycle-bin/removed') });

/** 0.15.1454: the sites hidden by a merge (read only) and the restore of a withdrawn file. */
export type RecycleBinSites = S['RecycleBinSites'];
export const useRecycleBinSites = () => useQuery({ queryKey: ['recycleBin', 'sites'], queryFn: () => api.get<RecycleBinSites>('/recycle-bin/sites') });

const refresh = (qc: ReturnType<typeof useQueryClient>) => { void qc.invalidateQueries({ queryKey: ['recycleBin'] }); void qc.invalidateQueries({ queryKey: ['registers'] }); };

export const useRestoreRecord = () => {
  const qc = useQueryClient();
  return useMutation<{ id: string; register_key: string; state: 'entry'; version: number }, ApiError, { id: string; version: number; reason: string }>({
    mutationFn: ({ id, version, reason }) => api.post(`/recycle-bin/${id}/restore`, { body: { reason }, version }),
    onSettled: () => refresh(qc),
  });
};

export const useRestoreFile = () => {
  const qc = useQueryClient();
  return useMutation<{ slot_status: string; file_id: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/recycle-bin/documents/${id}/restore`, { body: { reason } }),
    onSettled: () => { refresh(qc); void qc.invalidateQueries({ queryKey: ['documents'] }); },
  });
};

export const useSetRecycleRetention = () => {
  const qc = useQueryClient();
  return useMutation<{ retention_days: number; version: number }, ApiError, { version: number; retention_days: number; reason: string }>({
    mutationFn: ({ version, retention_days, reason }) => api.put('/recycle-bin/retention', { body: { retention_days, reason }, version }),
    onSettled: () => refresh(qc),
  });
};
