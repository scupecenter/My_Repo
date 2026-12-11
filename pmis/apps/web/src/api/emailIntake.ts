import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type EmailInboxSettings = S['EmailInboxSettings'];
export type EmailInboxSettingsInput = Omit<S['EmailInboxSettingsInput'], 'reason'> & { reason: string };
export type EmailInboxLog = S['EmailInboxLog'];
export type EmailInboxLogItem = S['EmailInboxLogItem'];
export type EmailInboxPreview = S['EmailInboxPreview'];

export const useEmailInboxSettings = () => useQuery({ queryKey: ['email-inbox-settings'], queryFn: () => api.get<EmailInboxSettings>('/settings/imports/email-inbox') });
export const useSetEmailInboxSettings = () => {
  const qc = useQueryClient();
  return useMutation<EmailInboxSettings, ApiError, { version: number } & EmailInboxSettingsInput>({
    mutationFn: ({ version, ...body }) => api.put('/settings/imports/email-inbox', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['email-inbox-settings'] }); },
  });
};
/** The log of the mails the gateway delivered (C5-7). `result` and `sender` narrow it. */
export const useEmailInboxLog = (result: string, sender: string, enabled: boolean) => useQuery({
  queryKey: ['email-inbox-log', result, sender], enabled,
  queryFn: () => api.get<EmailInboxLog>('/import-intake/email/log', { query: { ...(result ? { result } : {}), ...(sender ? { sender } : {}) } }),
});
export const useEmailInboxPreview = (id: string, enabled: boolean) => useQuery({
  queryKey: ['email-inbox-preview', id], enabled: enabled && !!id,
  queryFn: () => api.get<EmailInboxPreview>(`/import-intake/email/previews/${id}`),
});
export const useSetEmailInboxPreviewSheet = (id: string) => {
  const qc = useQueryClient();
  return useMutation<EmailInboxPreview, ApiError, { sheet: string }>({
    mutationFn: ({ sheet }) => api.post(`/import-intake/email/previews/${id}/sheet`, { body: { sheet } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['email-inbox-preview', id] }); void qc.invalidateQueries({ queryKey: ['email-inbox-log'] }); },
  });
};
export const useStageEmailInboxPreview = (id: string) => {
  const qc = useQueryClient();
  return useMutation<{ staged: number; already_known: number; already_waiting: number; skipped: number; batch: string }, ApiError, { kind: 'site' | 'contractor' | 'user' }>({
    mutationFn: ({ kind }) => api.post(`/import-intake/email/previews/${id}/stage`, { body: { kind } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['import-intake'] }); void qc.invalidateQueries({ queryKey: ['email-inbox-preview', id] }); },
  });
};
