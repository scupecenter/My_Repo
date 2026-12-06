import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** I-5 (migration 4243, contract 0.15.4248): public intake forms. Types follow contracts/openapi.yaml (PublicFormDefinition and the others). */
export interface PublicFormField {
  code: string; label_en: string; label_ar: string; field_type: 'text' | 'number' | 'date' | 'list' | 'yes_no'; required: boolean;
  options?: (string | { value?: string; code?: string; label_en?: string; label_ar?: string })[] | null;
}
export interface PublicFormDefinition { register_key: string; name: string; expires_at: string | null; max_value_chars?: number; fields: PublicFormField[] }
export interface PublicFormsSettings {
  enabled: boolean; honeypot: boolean; per_form_per_hour: number; per_ip_per_hour: number; max_pending: number; max_value_chars: number;
  updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean;
}
export type PublicFormsSettingsInput = Omit<PublicFormsSettings, 'updated_at' | 'updated_by' | 'can_edit'> & { reason: string };
export interface PublicFormAdmin {
  id: string; register_key: string; name: string; fields: string[]; required: string[]; site_id: string | null; enabled: boolean;
  expires_at: string | null; max_submissions: number | null; created_at?: string; pending: number; total: number;
}
/** Create returns the link token once (only its SHA-256 hash is stored, so it can never be listed again); update returns just the id. */
export interface PublicFormSaved { id: string; token?: string; register_key?: string }
export interface PublicFormInput {
  register_key?: string; name: string; fields: string[]; required: string[]; site_id: string; enabled?: boolean; expires_at?: string | null; max_submissions?: number | null; reason: string;
}
export interface PublicFormSubmission {
  id: string; form_id: string; form_name: string; register_key: string; status: 'pending' | 'accepted' | 'rejected'; data: Record<string, unknown>;
  note: string | null; record_id: string | null; created_at: string; reviewed_at: string | null;
}

export const usePublicForm = (token: string) =>
  useQuery({ queryKey: ['public-form', token], retry: false, staleTime: Infinity, queryFn: () => api.get<PublicFormDefinition>(`/public/forms/${encodeURIComponent(token)}`) });

export const useSubmitPublicForm = (token: string) =>
  useMutation<{ id: string; status: string }, ApiError, { data: Record<string, string | number | boolean>; website: string }>({
    mutationFn: (body) => api.post(`/public/forms/${encodeURIComponent(token)}/submit`, { body }),
  });

export const usePublicFormsSettings = () => useQuery({ queryKey: ['public-forms-settings'], staleTime: 60_000, queryFn: () => api.get<PublicFormsSettings>('/settings/public-forms') });
export function useSetPublicFormsSettings() {
  const qc = useQueryClient();
  return useMutation<PublicFormsSettings, ApiError, PublicFormsSettingsInput & { version: number }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/public-forms', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['public-forms-settings'] }),
  });
}

export const usePublicForms = (enabled = true) => useQuery({ queryKey: ['public-forms'], enabled, queryFn: () => api.get<PublicFormAdmin[]>('/public-forms') });
export function useSavePublicForm() {
  const qc = useQueryClient();
  return useMutation<PublicFormSaved, ApiError, { id?: string; body: PublicFormInput }>({
    mutationFn: ({ id, body }) => (id ? api.put(`/public-forms/${id}`, { body }) : api.post('/public-forms', { body })),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['public-forms'] }),
  });
}

export const usePublicFormSubmissions = (status: string) =>
  useQuery({ queryKey: ['public-form-submissions', status], queryFn: () => api.get<PublicFormSubmission[]>('/public-forms/submissions', { query: status ? { status } : {} }) });
export function useReviewPublicFormSubmission() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; action: 'accept' | 'reject'; note?: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/public-forms/submissions/${id}/review`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['public-form-submissions'] }); void qc.invalidateQueries({ queryKey: ['public-forms'] }); },
  });
}
