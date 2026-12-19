import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';
import type { CalendarSettings as CalendarSettingsBase } from '../../../../packages/contracts/src/shared/report-calendar.types';

type S = components['schemas'];
export type ExportSchedule = S['ExportSchedule'];
export type ExportScheduleInput = S['ExportScheduleInput'];

/** 0.15.99: the caller's scheduled Master exports. They start when the owner next opens Exports (no job runs as a person). */
export const useExportSchedules = () => useQuery({ queryKey: ['exportSchedules'], queryFn: () => api.get<{ items: ExportSchedule[] }>('/exports/schedules').then((r) => r.items) });

export const useSaveExportSchedule = () => {
  const qc = useQueryClient();
  return useMutation<{ items: ExportSchedule[] }, ApiError, ExportScheduleInput>({ mutationFn: (body) => api.put('/exports/schedules', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['exportSchedules'] }); void qc.invalidateQueries({ queryKey: ['scheduleCalendar'] }); } });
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

/** Calendar and delivery subscriptions (11712): one owner in the API rules; the web adds the door's version/can_edit. */
export interface CalendarSettings extends CalendarSettingsBase { version: number; can_edit: boolean }
export interface CalendarOccurrence { item_id: string; name: string; kind: string; date: string; send_time: number; weekend: boolean; conflict: boolean; holiday: boolean; missed: boolean; recipients: number; definition_version: number | null; version_mode: string }
interface ScheduleCalendar {
  from: string; to: string; total: number;
  days: { date: string; weekend: boolean; holiday: boolean; load: number; occurrences: CalendarOccurrence[] }[];
  conflicts: { date: string; send_time: number; count: number; names: string[] }[];
  recipient_conflicts: { date: string; send_time: number; recipient: string; count: number; names: string[] }[];
  missed: { item_id: string; name: string; date: string; send_time: number }[];
}
export const useScheduleCalendar = (from?: string, to?: string) => useQuery({
  queryKey: ['scheduleCalendar', from ?? '', to ?? ''], retry: false,
  queryFn: () => api.get<ScheduleCalendar>(`/exports/schedules/calendar${from && to ? `?from=${from}&to=${to}` : ''}`),
});
export const useCalendarSettings = () => useQuery({
  queryKey: ['calendarSettings'], retry: false,
  queryFn: () => api.get<CalendarSettings>('/exports/calendar/settings'),
});
export const useSaveCalendarSettings = () => {
  const qc = useQueryClient();
  return useMutation<CalendarSettings, ApiError, { version: number; reason: string; settings: Omit<CalendarSettings, 'version' | 'can_edit'> }>({
    mutationFn: ({ version, reason, settings }) => api.put('/exports/calendar/settings', { version, body: { ...settings, reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['calendarSettings'] }); void qc.invalidateQueries({ queryKey: ['scheduleCalendar'] }); },
  });
};
interface DeliverySubscription {
  id: string; target_kind: 'report' | 'design' | 'pack'; target_key: string; name: string;
  cadence: 'daily' | 'weekly' | 'monthly'; weekday: number | null; day_of_month: number | null;
  send_time: number; format: 'csv' | 'pdf' | 'xlsx'; channel: 'in_app' | 'mail' | 'both';
  digest: boolean; layout_hash: string | null; paused: boolean; next_due: string | null;
  definition_version: number | null; version_mode: 'follow' | 'pin';
}
export interface DeliverySubscriptionInput {
  id?: string; target_kind: 'report' | 'design' | 'pack'; target_key: string; name: string;
  cadence: 'daily' | 'weekly' | 'monthly'; weekday?: number; day_of_month?: number; send_time?: number;
  format?: 'csv' | 'pdf' | 'xlsx'; channel?: 'in_app' | 'mail' | 'both'; digest?: boolean; paused?: boolean;
  definition_version?: number; version_mode?: 'follow' | 'pin';
}
export const useDeliverySubscriptions = () => useQuery({
  queryKey: ['deliverySubscriptions'], retry: false,
  queryFn: () => api.get<{ items: DeliverySubscription[] }>('/exports/subscriptions').then((r) => r.items),
});
export const useSaveDeliverySubscription = () => {
  const qc = useQueryClient();
  return useMutation<DeliverySubscription, ApiError, DeliverySubscriptionInput>({
    mutationFn: (body) => api.put('/exports/subscriptions', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['deliverySubscriptions'] }); void qc.invalidateQueries({ queryKey: ['scheduleCalendar'] }); },
  });
};
export const useDeleteDeliverySubscription = () => {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del(`/exports/subscriptions/${id}`),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['deliverySubscriptions'] }); void qc.invalidateQueries({ queryKey: ['scheduleCalendar'] }); },
  });
};

/** DIRECT-ACT-46 (9994): unified delivery recipients, enable/format, test delivery, results log, delete. */
export type DeliveryRecipient = { kind: 'email'; address: string } | { kind: 'push'; user_id: string };
export interface ScheduleDelivery { schedule_id: string; enabled: boolean; format: string; push: boolean; emails: string[]; user_ids: string[]; recipients: DeliveryRecipient[]; recipient_limit: number }
export interface DeliveryLogRow { id: string; run_id: string | null; trigger: string; channel: string; recipient_masked: string; status: string; attempts: number; reason_code: string | null; detail: string | null; started_at: string; finished_at: string | null }
export const useScheduleDelivery = (id: string | null) => useQuery({ queryKey: ['scheduleDelivery', id], enabled: Boolean(id), retry: false, queryFn: () => api.get<ScheduleDelivery>(`/exports/schedules/${id}/delivery`) });
export const useSaveScheduleDelivery = () => { const qc = useQueryClient(); return useMutation<ScheduleDelivery, ApiError, { id: string; recipients: DeliveryRecipient[]; enabled: boolean; format: string; push: boolean }>({ mutationFn: ({ id, ...body }) => api.put(`/exports/schedules/${id}/delivery`, { body }), onSettled: (_d, _e, v) => void qc.invalidateQueries({ queryKey: ['scheduleDelivery', v.id] }) }); };
export const useDeleteScheduleDelivery = () => { const qc = useQueryClient(); return useMutation<{ deleted: boolean }, ApiError, string>({ mutationFn: (id) => api.del(`/exports/schedules/${id}/delivery`), onSettled: (_d, _e, id) => { void qc.invalidateQueries({ queryKey: ['scheduleDelivery', id] }); void qc.invalidateQueries({ queryKey: ['scheduleDeliveryLog', id] }); } }); };
export const useTestScheduleDelivery = () => { const qc = useQueryClient(); return useMutation<{ job_id: string | null; trigger: string; results: DeliveryLogRow[] }, ApiError, string>({ mutationFn: (id) => api.post(`/exports/schedules/${id}/delivery/test-send`, { body: {} }), onSettled: (_d, _e, id) => void qc.invalidateQueries({ queryKey: ['scheduleDeliveryLog', id] }) }); };
export const useScheduleDeliveryLog = (id: string | null) => useQuery({ queryKey: ['scheduleDeliveryLog', id], enabled: Boolean(id), retry: false, queryFn: () => api.get<{ items: DeliveryLogRow[] }>(`/exports/schedules/${id}/delivery/log`).then((r) => r.items) });
export const searchDeliveryCandidates = (id: string, q: string) => api.get<{ items: { user_id: string; display_name: string }[] }>(`/exports/schedules/${id}/delivery/candidates?q=${encodeURIComponent(q)}`).then((r) => r.items);
