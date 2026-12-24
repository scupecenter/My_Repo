import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Support Centre + tickets + break-glass (items 124-129, migration 9704). */
export interface SupportConfig {
  company_name: string; company_email: string; company_phone: string; company_whatsapp: string;
  working_hours: string; portal_url: string; emergency_note: string;
  ticketing_enabled: boolean; delivery_mode: string; include_diagnostics_default: boolean;
  max_attachment_mb: number; can_open_ticket: boolean; is_system_admin: boolean;
}
export interface SupportTicket {
  id: string; ref: string; title: string; body: string; category: string; priority: string; state: string;
  delivery_mode: string; include_diagnostics: boolean; diagnostics: unknown;
  created_at: string; updated_at: string; sent_at: string | null;
  attachments: { id: string; name: string; content_type: string; size_bytes: number; sha256: string; scan_state: string }[];
  deliveries: { id: string; channel: string; state: string; attempts: number; last_error: string | null }[];
}
export interface SupportAdminSettings { settings: Record<string, unknown>; webhook_secret_set: boolean }

export const useSupportConfig = () => useQuery({ queryKey: ['support-config'], retry: false, staleTime: 60_000, queryFn: () => api.get<SupportConfig>('/support-centre/config') });
export const useSupportTickets = () => useQuery({ queryKey: ['support-tickets'], retry: false, queryFn: () => api.get<{ items: SupportTicket[] }>('/support-centre/tickets').then((r) => r.items) });
export const useSupportAdminSettings = (enabled = true) => useQuery({ queryKey: ['support-admin-settings'], enabled, retry: false, queryFn: () => api.get<SupportAdminSettings>('/settings/support-centre') });

const invalidate = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ['support-tickets'] });
  void qc.invalidateQueries({ queryKey: ['support-config'] });
  void qc.invalidateQueries({ queryKey: ['support-admin-settings'] });
};
export const useSaveSupportSettings = () => {
  const qc = useQueryClient();
  return useMutation<SupportAdminSettings, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.put('/settings/support-centre', { body }), onSettled: () => invalidate(qc),
  });
};
export const useCreateTicket = () => {
  const qc = useQueryClient();
  return useMutation<SupportTicket, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.post('/support-centre/tickets', { body }), onSettled: () => invalidate(qc),
  });
};
export const useAttachTicket = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; name: string; content_type: string; content_base64: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/support-centre/tickets/${id}/attachments`, { body }), onSettled: () => invalidate(qc),
  });
};
export const useSendTicket = () => {
  const qc = useQueryClient();
  return useMutation<{ ticket: SupportTicket; deliveries: unknown[]; file_fallback: boolean }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/support-centre/tickets/${id}/send`, { body: { reason } }), onSettled: () => invalidate(qc),
  });
};
export const useTransitionTicket = () => {
  const qc = useQueryClient();
  return useMutation<SupportTicket, ApiError, { id: string; to: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/support-centre/tickets/${id}/transition`, { body }), onSettled: () => invalidate(qc),
  });
};
export const useDiagnosticsPreview = () => useMutation<{ diagnostics: unknown }, ApiError, { diagnostics: unknown }>({
  mutationFn: (body) => api.post('/support-centre/diagnostics/preview', { body }),
});
export const useBreakGlass = () => useMutation<Record<string, unknown>, ApiError, { to_user_id: string; rights: string[]; hours: number; ticket_ref?: string; reason: string }>({
  mutationFn: (body) => api.post('/support-access/break-glass', { body }),
});
