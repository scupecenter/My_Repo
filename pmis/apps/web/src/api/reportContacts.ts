import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, postBlob } from './client';

type S = import('./schema').components['schemas'];
/** m166 (migration 1113, contract 0.15.1113): reports to company contacts. The switch is off by default. */
export type ReportContactsSetting = S['ReportContactsSetting'];
export type ReportContactOptions = S['ReportContactOptions'];
export type ReportContactPreview = S['ReportContactPreview'];
export type ReportContactSendResult = S['ReportContactSendResult'];

export const useReportContactsSetting = () =>
  useQuery({ queryKey: ['report-contacts-setting'], retry: false, queryFn: () => api.get<ReportContactsSetting>('/settings/report-contacts') });
export const useSetReportContacts = () => {
  const qc = useQueryClient();
  return useMutation<ReportContactsSetting, ApiError, { version: number; reason: string; enabled: boolean; reports: string[]; text_enabled: boolean; pdf_enabled: boolean; max_attachment_kb: number }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/report-contacts', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['report-contacts-setting'] }); void qc.invalidateQueries({ queryKey: ['report-contacts-options'] }); },
  });
};
export const useReportContactOptions = (partyId: string | undefined) =>
  useQuery({ queryKey: ['report-contacts-options', partyId], enabled: !!partyId, retry: false, queryFn: () => api.get<ReportContactOptions>('/reports/company-contacts/options', { query: { party_id: partyId } }) });
export interface ReportContactReq { party_id: string; report: string; contact_ids: string[]; format: 'text' | 'pdf' }
export const previewReportFile = (req: ReportContactReq) => postBlob('/reports/company-contacts/preview-file', req);
export const usePreviewReportContact = () =>
  useMutation<ReportContactPreview, ApiError, ReportContactReq>({ mutationFn: (body) => api.post('/reports/company-contacts/preview', { body }) });
export const useSendReportContact = () =>
  useMutation<ReportContactSendResult, ApiError, ReportContactReq>({ mutationFn: (body) => api.post('/reports/company-contacts/send', { body: { ...body, confirm: true } }) });
