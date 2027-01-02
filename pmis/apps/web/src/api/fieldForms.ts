import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { FieldForms, FieldFormQcDecision, FieldFormQcPoint, FieldFormQcState, FieldFormSubmission } from './types';

/** 0.15.1496 (migration 1496): the field form kinds (Settings > Screens > Field forms), and the filled forms of a site. */
export const useFieldForms = () => useQuery({ queryKey: ['field-forms'], queryFn: () => api.get<FieldForms>('/settings/field-forms') });
export const useSiteFieldForms = (siteId: string | null | undefined) => useQuery({
  queryKey: ['field-forms-site', siteId], enabled: !!siteId, retry: false,
  queryFn: async () => (await api.get<{ items: FieldFormSubmission[] }>(`/sites/${siteId}/field-forms`)).items,
});
export const useSetFieldForms = () => {
  const qc = useQueryClient();
  return useMutation<FieldForms, ApiError, { version: number; forms: FieldForms['forms']; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/field-forms', { version, body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['field-forms'] }); },
  });
};

/** ISDP-05 (0.15.1510): KCP/Smart QC review of a filled form. */
interface FieldFormQcReport {
  site_id: string; total: number; kcp: number; smart_qc: number;
  pass: number; fail: number; pending: number; approved: number;
  rejected: number; rework: number; skipped: number;
  critical_failed: number; blocking_open: number; overdue_pending: number;
  snags_created: number; ncrs_created: number; pass_rate: number | null;
  points: (FieldFormQcPoint & { sla_days?: number; overdue?: boolean; overdue_days?: number })[];
}
export const useFieldFormQc = (id: string | null | undefined) => useQuery({
  queryKey: ['field-form-qc', id], enabled: !!id, retry: false,
  queryFn: () => api.get<FieldFormQcState>(`/field-forms/${id}/qc`),
});
export const useSiteFieldFormQcReport = (siteId: string | null | undefined, enabled = true) => useQuery({
  queryKey: ['field-form-qc-report', siteId], enabled: !!siteId && enabled, retry: false,
  queryFn: () => api.get<FieldFormQcReport>(`/sites/${siteId}/field-forms/qc-report`),
});
export const useFieldFormPhoto = (id: string, key: string, enabled: boolean) => useQuery({
  queryKey: ['field-form-photo', id, key], enabled, retry: false, staleTime: Infinity,
  queryFn: async () => (await api.get<{ photo: string }>(`/field-forms/${id}/photos/${key}`)).photo,
});
export const useDecideFieldFormQc = (id: string, siteId?: string | null) => {
  const qc = useQueryClient();
  return useMutation<FieldFormQcState, ApiError, FieldFormQcDecision>({
    mutationFn: (body) => api.post(`/field-forms/${id}/qc-decision`, { body }),
    onSuccess: (state) => {
      qc.setQueryData(['field-form-qc', id], state);
      void qc.invalidateQueries({ queryKey: ['field-form-qc-report', siteId] });
      void qc.invalidateQueries({ queryKey: ['field-forms-site', siteId] });
    },
  });
};
export const useFieldFormQcAiDraft = (id: string) => useMutation<{ draft: boolean; text: string }, ApiError, void>({
  mutationFn: () => api.post(`/field-forms/${id}/qc-ai-draft`, { body: {} }),
});
