import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** Contract 0.15.3054 (FT-15): inbound mail addresses, one per register. Settings > Security > Email-in. The token is shown once. */
export interface MailInboundAddress {
  id: string;
  register_key: string;
  local_part: string;
  title_column: string;
  body_column: string;
  site_id: string | null;
  allowed_senders: string[];
  enabled: boolean;
  require_auth: boolean;
  review_drafts: boolean;
  owner_id: string | null;
  created_at: string;
  updated_at: string;
}
/** Create and rotate answer the address plus the one-time token. */
export type MailInboundSaved = MailInboundAddress & { token?: string };
export interface MailInboundMessage {
  id: string;
  message_id: string;
  from_address: string;
  subject: string;
  status: 'created' | 'failed' | 'rejected' | 'duplicate' | 'draft';
  spf: string | null;
  dkim: string | null;
  record_id: string | null;
  record_key: string | null;
  error: string | null;
  created_at: string;
  attachments: { id?: string; filename?: string }[];
}
export interface MailInboundInput {
  register_key: string;
  local_part: string;
  title_column: string;
  body_column: string;
  site_id?: string | null;
  allowed_senders?: string[];
  enabled?: boolean;
  require_auth?: boolean;
  review_drafts?: boolean;
  rotate?: boolean;
  reason: string;
}

/** A mail held for review by an address with review_drafts on (migration 8083). */
export interface MailInboundDraft {
  id: string;
  address_id: string;
  local_part: string;
  register_key: string;
  message_id: string;
  from_address: string;
  subject: string;
  body: string;
  spf: string | null;
  dkim: string | null;
  status: 'pending' | 'converted' | 'discarded';
  record_id: string | null;
  note: string | null;
  reviewed_at: string | null;
  created_at: string;
}

const KEY = ['mailInbound'];
const BASE = '/settings/integrations/mail-inbound';

export const useMailInbound = () => useQuery({ queryKey: KEY, queryFn: () => api.get<{ items: MailInboundAddress[] }>(BASE).then((r) => r.items) });
export const useMailInboundMessages = (id: string | null) =>
  useQuery({ queryKey: ['mailInboundMessages', id], enabled: !!id, queryFn: () => api.get<{ items: MailInboundMessage[] }>(`${BASE}/${id}/messages`).then((r) => r.items) });

export function useSaveMailInbound() {
  const qc = useQueryClient();
  return useMutation<MailInboundSaved, ApiError, { id?: string; body: MailInboundInput }>({
    mutationFn: ({ id, body }) => (id ? api.put(`${BASE}/${id}`, { body }) : api.post(BASE, { body })),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDeleteMailInbound() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/${id}/delete`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export const useMailInboundDrafts = (status: string | null) =>
  useQuery({ queryKey: ['mailInboundDrafts', status], queryFn: () => api.get<{ items: MailInboundDraft[] }>(`${BASE}/drafts`, { query: status ? { status } : {} }).then((r) => r.items) });

export function useReviewMailInboundDraft() {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string; record_id: string | null }, ApiError, { id: string; action: 'converted' | 'discarded'; note: string; record_id?: string | null }>({
    mutationFn: ({ id, ...body }) => api.post(`${BASE}/drafts/${id}/review`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['mailInboundDrafts'] }); void qc.invalidateQueries({ queryKey: ['mailInboundMessages'] }); },
  });
}
