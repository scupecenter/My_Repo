import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** Support Center (999684): contact settings, tickets, diagnostics, break-glass. */
export interface SupportCenterState {
  company_name: string; email: string; phone: string; whatsapp: string;
  working_hours: string; portal_url: string; emergency_note: string;
  ticketing: { enabled: boolean; categories: string[]; priorities: string[]; default_priority: string; allow_attachments: boolean };
  delivery: { enabled: boolean; mode: string; modes?: string[] };
  diagnostics: { enabled: boolean };
  attachment: { scan_required: boolean; max_mb: number; allowed_types: string[] };
  can_admin: boolean;
  admin: null | {
    webhook: { enabled: boolean; url: string; timeout_seconds: number };
    webhook_secret_set: boolean;
    roles: { admin_roles: string[]; agent_roles: string[]; viewer_roles: string[] };
    redact: { enabled: boolean; redact_emails: boolean; redact_phones: boolean; patterns: string[] };
    break_glass: { enabled: boolean; max_ttl_hours: number; default_ttl_hours: number; allowed_rights: string[] };
  };
}
interface SupportTicket {
  id: string; ref: string; title: string; body: string; category: string; priority: string;
  status: string; version: number; created_at: string; has_diagnostics: boolean;
  attachments: { id: string; file_name: string; scan_status: string; size_bytes: number }[];
  deliveries: { id: string; channel: string; status: string; target: string | null }[];
  events: { event: string; created_at: string }[];
}
interface BreakGlassState {
  settings: { enabled: boolean; max_ttl_hours: number; default_ttl_hours: number; allowed_rights: string[] };
  sessions: { id: string; delegation_id: string; subject_user_id: string; reason: string; ttl_hours: number; status: string; expires_at: string }[];
}

export const useSupportCenter = () =>
  useQuery({ queryKey: ['support-center'], queryFn: () => api.get<SupportCenterState>('/support-center') });
export const useSupportTickets = (scope: 'mine' | 'all') =>
  useQuery({ queryKey: ['support-tickets', scope], queryFn: () => api.get<{ items: SupportTicket[] }>(`/support-tickets?scope=${scope}`).then((r) => r.items) });
export const useBreakGlass = (enabled = true) =>
  useQuery({ queryKey: ['break-glass'], enabled, queryFn: () => api.get<BreakGlassState>('/settings/support-center/break-glass') });

function useSupportMutation<TBody, TOut = unknown>(fn: (b: TBody) => Promise<TOut>) {
  const qc = useQueryClient();
  return useMutation<TOut, ApiError, TBody>({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['support-center'] });
      void qc.invalidateQueries({ queryKey: ['support-tickets'] });
      void qc.invalidateQueries({ queryKey: ['break-glass'] });
      void qc.invalidateQueries({ queryKey: ['support-grants'] });
    },
  });
}
export const useSaveSupportCenter = () =>
  useSupportMutation<{ reason: string; settings: Record<string, unknown> }, SupportCenterState>(
    (b) => api.put('/settings/support-center/settings', { body: b }));
export const useSetWebhookSecret = () =>
  useSupportMutation<{ reason: string; secret: string }>(
    (b) => api.post('/settings/support-center/webhook-secret', { body: b }));
export const useCreateTicket = () =>
  useSupportMutation<{ title: string; body: string; category: string; priority?: string; context?: Record<string, unknown>; diagnostics?: Record<string, unknown> }, SupportTicket>(
    (b) => api.post('/support-tickets', { body: b }));
export const useTicketTransition = () =>
  useSupportMutation<{ id: string; to: string; note?: string }, SupportTicket>(
    (b) => api.post(`/support-tickets/${b.id}/transitions`, { body: { to: b.to, note: b.note } }));
export const useTicketAttachment = () =>
  useSupportMutation<{ id: string; file_name: string; content_base64: string }>(
    (b) => api.post(`/support-tickets/${b.id}/attachments`, { body: { file_name: b.file_name, content_base64: b.content_base64 } }));
export const useTicketDelivery = () =>
  useSupportMutation<{ id: string }, { deliveries: { id: string; channel: string; status: string; target: string | null; detail?: { file_name?: string; content_base64?: string } }[] }>(
    (b) => api.post(`/support-tickets/${b.id}/deliveries`, { body: {} }));
export const useDiagnosticsPreview = () =>
  useSupportMutation<{ context?: Record<string, unknown>; client_error?: string }, { bundle: Record<string, unknown>; preview: boolean }>(
    (b) => api.post('/support-center/diagnostics/previews', { body: b }));
export const useBreakGlassActivate = () =>
  useSupportMutation<{ reason: string; to_user_id: string; rights: string[]; ttl_hours: number; ticket_id?: string }>(
    (b) => api.post('/settings/support-center/break-glass/sessions', { body: b }));
export const useBreakGlassRevoke = () =>
  useSupportMutation<{ id: string; reason: string }>(
    (b) => api.del(`/settings/support-center/break-glass/sessions/${b.id}`, { body: { reason: b.reason } }));
