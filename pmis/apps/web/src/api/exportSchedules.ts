import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type ExportSchedule = S['ExportSchedule'];
export type ExportScheduleInput = S['ExportScheduleInput'];

/** 0.15.99: the caller's scheduled Master exports. They start when the owner next opens Exports (no job runs as a person). */
export const useExportSchedules = () => useQuery({ queryKey: ['exportSchedules'], queryFn: () => api.get<{ items: ExportSchedule[] }>('/exports/schedules').then((r) => r.items) });

export const useSaveExportSchedule = () => {
  const qc = useQueryClient();
  return useMutation<{ items: ExportSchedule[] }, ApiError, ExportScheduleInput>({ mutationFn: (body) => api.put('/exports/schedules', { body }), onSettled: () => void qc.invalidateQueries({ queryKey: ['exportSchedules'] }) });
};

export const useDeleteExportSchedule = () => {
  const qc = useQueryClient();
  return useMutation<{ items: ExportSchedule[] }, ApiError, string>({ mutationFn: (id) => api.del(`/exports/schedules/${id}`), onSettled: () => void qc.invalidateQueries({ queryKey: ['exportSchedules'] }) });
};

/** R1-3 (m-18): test-send a schedule draft before saving it — starts the export now, saves and marks nothing. */
export const useTestSendExportSchedule = () => {
  return useMutation<{ job_id: string | null }, ApiError, ExportScheduleInput>({ mutationFn: (body) => api.post('/exports/schedules/test-send', { body }) });
};

/** R1-3 (m-24): transfer a schedule to a new owner. */
export const useTransferExportSchedule = () => {
  const qc = useQueryClient();
  return useMutation<{ items: ExportSchedule[] }, ApiError, { id: string; new_owner_id: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/exports/schedules/${id}/transfer`, { body }), onSettled: () => void qc.invalidateQueries({ queryKey: ['exportSchedules'] }),
  });
};

/** 0.15.584: the system switch that lets schedules marked unattended run without their owner (default OFF; System Admin, reason, If-Match). */
export type ExportUnattended = S['ExportUnattended'];
export const useExportUnattended = () => useQuery({ queryKey: ['exportUnattended'], queryFn: () => api.get<ExportUnattended>('/exports/unattended') });
export const useSetExportUnattended = () => {
  const qc = useQueryClient();
  return useMutation<ExportUnattended, ApiError, { version: number; enabled: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/exports/unattended', { version, body }), onSettled: () => void qc.invalidateQueries({ queryKey: ['exportUnattended'] }),
  });
};
