import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

/** Report Center (contract 0.15.598): the ready report library and a run of one report. Reads only. */
type S = components['schemas'];
export type ReportLibrary = S['ReportLibrary'];
export type ReportRunInput = S['ReportRunInput'];
export type ReportRun = S['ReportRun'];

export const useReportLibrary = () => useQuery({ queryKey: ['report-library'], queryFn: () => api.get<ReportLibrary>('/reports/library') });
export const useRunReport = () => useMutation<ReportRun, ApiError, { key: string; params?: ReportRunInput }>({
  mutationFn: ({ key, params }) => api.post<ReportRun>(`/reports/${key}/run`, { body: params ?? {} }),
});

export type ReportSendInput = S['ReportSendInput'];
export type ReportSendResult = S['ReportSendResult'];
export type ReportDeliveries = S['ReportDeliveries'];

/** Send by email (step 4a): to system users only; the mail carries a link and no data. */
export function useSendReport() {
  const qc = useQueryClient();
  return useMutation<ReportSendResult, ApiError, { key: string; input: ReportSendInput }>({
    mutationFn: ({ key, input }) => api.post<ReportSendResult>(`/reports/${key}/send`, { body: input }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-deliveries'] }),
  });
}
export const useReportDeliveries = () => useQuery({ queryKey: ['report-deliveries'], queryFn: () => api.get<ReportDeliveries>('/reports/deliveries') });
export const fetchReportSnapshot = (id: string) => api.get<ReportRun>(`/reports/deliveries/${id}/snapshot`);

export type ReportSchedules = S['ReportSchedules'];
export type ReportSchedule = S['ReportSchedule'];
export type ReportScheduleInput = S['ReportScheduleInput'];
export const useReportSchedules = () => useQuery({ queryKey: ['report-schedules'], queryFn: () => api.get<ReportSchedules>('/reports/schedules') });
export function useSaveReportSchedule() {
  const qc = useQueryClient();
  return useMutation<ReportSchedule, ApiError, ReportScheduleInput>({
    mutationFn: (input) => api.put<ReportSchedule>('/reports/schedules', { body: input }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-schedules'] }),
  });
}
export function useRemoveReportSchedule() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/reports/schedules/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-schedules'] }),
  });
}

export type ReportDesigns = S['ReportDesigns'];
export type ReportDesign = S['ReportDesign'];
export type ReportDesignInput = S['ReportDesignInput'];
export const useReportDesigns = (reportKey: string) => useQuery({ queryKey: ['report-designs', reportKey], enabled: !!reportKey, queryFn: () => api.get<ReportDesigns>('/reports/designs', { query: { report_key: reportKey } }) });
export function useSaveReportDesign() {
  const qc = useQueryClient();
  return useMutation<ReportDesign, ApiError, ReportDesignInput>({
    mutationFn: (input) => api.put<ReportDesign>('/reports/designs', { body: input }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-designs'] }),
  });
}
export function useRemoveReportDesign() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/reports/designs/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-designs'] }),
  });
}
/** 0.15.1820: a text notice to saved company contacts, behind a switch that is OFF by default (Settings > Data > Reports). */
export type ReportsCompanyContacts = S['ReportsCompanyContacts'];
export type ReportSendContactsInput = S['ReportSendContactsInput'];
export type ReportSendContactsResult = S['ReportSendContactsResult'];
export const useCompanyContactsSwitch = () => useQuery({ queryKey: ['reports-company-contacts'], queryFn: () => api.get<ReportsCompanyContacts>('/settings/reports/company-contacts') });
export function useSetCompanyContactsSwitch() {
  const qc = useQueryClient();
  return useMutation<ReportsCompanyContacts, ApiError, { version: number; enabled: boolean; reason: string }>({
    mutationFn: ({ version, enabled, reason }) => api.put<ReportsCompanyContacts>('/settings/reports/company-contacts', { version, body: { enabled, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['reports-company-contacts'] }),
  });
}
export function useSendReportToContacts() {
  const qc = useQueryClient();
  return useMutation<ReportSendContactsResult, ApiError, { key: string; input: ReportSendContactsInput }>({
    mutationFn: ({ key, input }) => api.post<ReportSendContactsResult>(`/reports/${key}/send-contacts`, { body: input }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-deliveries'] }),
  });
}

export type ReportsSettings = S['ReportsSettings'];
export type ReportsSettingsInput = S['ReportsSettingsInput'];
export const useReportsSettings = () => useQuery({ queryKey: ['reports-settings'], queryFn: () => api.get<ReportsSettings>('/settings/reports') });
export function useSetReportsSettings() {
  const qc = useQueryClient();
  return useMutation<ReportsSettings, ApiError, { version: number; body: ReportsSettingsInput }>({
    mutationFn: ({ version, body }) => api.put<ReportsSettings>('/settings/reports', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['reports-settings'] }); void qc.invalidateQueries({ queryKey: ['report-library'] }); },
  });
}
