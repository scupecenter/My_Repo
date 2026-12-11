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

/** 0.15.584: the system switch that lets schedules marked unattended run without their owner (default OFF; System Admin, reason, If-Match). */
export type ExportUnattended = S['ExportUnattended'];
export const useExportUnattended = () => useQuery({ queryKey: ['exportUnattended'], queryFn: () => api.get<ExportUnattended>('/exports/unattended') });
export const useSetExportUnattended = () => {
  const qc = useQueryClient();
  return useMutation<ExportUnattended, ApiError, { version: number; enabled: boolean; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/exports/unattended', { version, body }), onSettled: () => void qc.invalidateQueries({ queryKey: ['exportUnattended'] }),
  });
};

/** C1-7 (10284): the working hours the every-working-hour cadence runs in (System Admin, reason, If-Match). */
export type WorkingHours = S['WorkingHours'];
export type WorkingHoursInput = S['WorkingHoursInput'];
export const useWorkingHours = () => useQuery({ queryKey: ['workingHours'], queryFn: () => api.get<WorkingHours>('/exports/working-hours') });
export const useSetWorkingHours = () => {
  const qc = useQueryClient();
  return useMutation<WorkingHours, ApiError, { version: number; days: number[]; start_time: string; end_time: string; timezone: string; holidays: string[]; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/exports/working-hours', { version, body }), onSettled: () => void qc.invalidateQueries({ queryKey: ['workingHours'] }),
  });
};

/** C1-7 (10284): the next runs of one schedule draft (default 5, at most 10). */
export const usePreviewScheduleRuns = () =>
  useMutation<{ runs: string[] }, ApiError, { item: ExportScheduleInput; after?: string; n?: number }>({
    mutationFn: (body) => api.post('/exports/schedules/preview', { body }),
  });
