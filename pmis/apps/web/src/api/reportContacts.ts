import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, postBlob } from './client';

type S = import('./schema').components['schemas'];
/** m166 (migration 1873, contract 0.15.1873): reports to company contacts. The switch is off by default. */
export type ReportContactsSetting = S['ReportContactsSetting'];
export type ReportContactOptions = S['ReportContactOptions'];
export type ReportContactPreview = S['ReportContactPreview'];
export type ReportContactSendResult = S['ReportContactSendResult'];

export const useReportContactsSetting = () =>
  useQuery({ queryKey: ['report-contacts-setting'], retry: false, queryFn: () => api.get<ReportContactsSetting>('/settings/report-contacts') });
export const useSetReportContacts = () => {
  const qc = useQueryClient();
  return useMutation<ReportContactsSetting, ApiError, { version: number; reason: string; enabled: boolean; reports: string[]; text_enabled: boolean; attachments_enabled: boolean; allowed_types: string[]; allow_upload: boolean; allow_executables: boolean; max_attachment_kb: number; figures_in_body: boolean }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/report-contacts', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['report-contacts-setting'] }); void qc.invalidateQueries({ queryKey: ['report-contacts-options'] }); },
  });
};
export const useReportContactOptions = (partyId: string | undefined) =>
  useQuery({ queryKey: ['report-contacts-options', partyId], enabled: !!partyId, retry: false, queryFn: () => api.get<ReportContactOptions>('/reports/company-contacts/options', { query: { party_id: partyId } }) });
export interface ReportContactReq { party_id: string; report: string; contact_ids: string[]; format: 'text' | 'pdf' | 'xlsx' | 'upload'; file?: File | null }
export const previewReportFile = (req: ReportContactReq) => postBlob('/reports/company-contacts/preview-file', { party_id: req.party_id, report: req.report, contact_ids: req.contact_ids, format: req.format });
/** A request with a file goes as multipart (contact_ids as a JSON list); without a file it is plain JSON. */
const wire = (r: ReportContactReq, extra: Record<string, unknown> = {}): unknown => {
  if (r.format !== 'upload' || !r.file) return { party_id: r.party_id, report: r.report, contact_ids: r.contact_ids, format: r.format, ...extra };
  const f = new FormData();
  f.append('party_id', r.party_id); f.append('report', r.report); f.append('contact_ids', JSON.stringify(r.contact_ids)); f.append('format', r.format);
  for (const [k, v] of Object.entries(extra)) f.append(k, String(v));
  f.append('file', r.file, r.file.name);
  return f;
};
export const usePreviewReportContact = () =>
  useMutation<ReportContactPreview, ApiError, ReportContactReq>({ mutationFn: (req) => api.post('/reports/company-contacts/preview', { body: wire(req) }) });
export const useSendReportContact = () =>
  useMutation<ReportContactSendResult, ApiError, ReportContactReq>({ mutationFn: (req) => api.post('/reports/company-contacts/send', { body: wire(req, { confirm: true }) }) });
