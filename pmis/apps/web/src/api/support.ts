import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { SupportTicket, SupportTicketCategory, SupportTicketRow, SupportTicketStatus, SupportTicketsModule } from './types';

/** Support tickets (migration 3400, contract 0.15.3400). The module is OFF by default; everyone reports and reads their own, administrators run the inbox. */
export const useSupportModule = () => useQuery({ queryKey: ['support-module'], staleTime: 60_000, queryFn: () => api.get<SupportTicketsModule>('/settings/support-tickets-module') });
export function useSetSupportModule() {
  const qc = useQueryClient();
  return useMutation<SupportTicketsModule, ApiError, { version: number; enabled: boolean; group_id: string | null; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/support-tickets-module', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['support-module'] }),
  });
}

export const useSupportTickets = (scope: 'mine' | 'inbox', status?: SupportTicketStatus, enabled = true) =>
  useQuery({ queryKey: ['support-tickets', scope, status ?? 'all'], enabled, queryFn: () => api.get<{ items: SupportTicketRow[] }>('/support-tickets', { query: { scope, ...(status ? { status } : {}) } }).then((r) => r.items) });
export const useSupportTicket = (id: string | null) =>
  useQuery({ queryKey: ['support-ticket', id], enabled: !!id, queryFn: () => api.get<SupportTicket>(`/support-tickets/${id}`) });

export interface TicketContext { page_url?: string; register_key?: string; record_id?: string; role?: string; browser?: string; client_error_id?: string }
export function useSubmitTicket() {
  const qc = useQueryClient();
  return useMutation<{ id: string; thread_id: string }, ApiError, { category: SupportTicketCategory; text: string; context: TicketContext; file?: Blob | null }>({
    mutationFn: ({ category, text, context, file }) => {
      const fd = new FormData();
      fd.append('category', category); fd.append('text', text); fd.append('context', JSON.stringify(context));
      if (file) fd.append('file', file, 'screenshot.jpg');
      return api.post('/support-tickets', { idempotencyKey: crypto.randomUUID(), body: fd });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['support-tickets'] }),
  });
}
export function useSetSupportTicket() {
  const qc = useQueryClient();
  return useMutation<SupportTicket, ApiError, { id: string; version: number; status?: SupportTicketStatus; reply?: string }>({
    mutationFn: ({ id, version, ...body }) => api.put(`/support-tickets/${id}`, { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['support-tickets'] }); void qc.invalidateQueries({ queryKey: ['support-ticket'] }); },
  });
}
