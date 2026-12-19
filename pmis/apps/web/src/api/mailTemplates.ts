import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Email templates (migration 12413): one per mail kind, edited in Settings > Alerts > Mail.
 * A template wraps the composed subject/body: {{subject}}, {{body}}, {{kind}}, {{app_url}}.
 * The seeded default is exactly {{subject}} / {{body}}, so mail is unchanged until an admin edits one. */
export interface MailTemplate {
  kind: string;
  enabled: boolean;
  subject_template: string;
  body_template: string;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}
export interface MailTemplates {
  items: MailTemplate[];
  placeholders: string[];
}
export interface MailTemplateInput {
  enabled: boolean;
  subject_template: string;
  body_template: string;
  reason: string;
  version?: number;
}

export const useMailTemplates = () =>
  useQuery({ queryKey: ['mailTemplates'], queryFn: () => api.get<MailTemplates>('/admin/mail/templates') });

export function useSaveMailTemplate() {
  const qc = useQueryClient();
  return useMutation<MailTemplate, ApiError, { kind: string; body: MailTemplateInput }>({
    mutationFn: ({ kind, body }) => api.put<MailTemplate>(`/admin/mail/templates/${kind}`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['mailTemplates'] }); },
  });
}

export function useResetMailTemplate() {
  const qc = useQueryClient();
  return useMutation<MailTemplate, ApiError, { kind: string; reason: string; version?: number }>({
    mutationFn: ({ kind, reason, version }) => api.post<MailTemplate>(`/admin/mail/templates/${kind}/reset`, { body: { reason, version } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['mailTemplates'] }); },
  });
}
