import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** M5 (migration 2200): the Mail section. Types are local until contracts/openapi.yaml is regenerated for 2200. */
export interface MailModuleState { enabled: boolean; version: number; updated_at: string | null; updated_by: string | null }
export interface MailAccount {
  id: string; provider: 'graph' | 'ews' | 'imap'; email_address: string; display_name: string;
  config: Record<string, unknown>; status: 'pending' | 'active' | 'error' | 'off';
  last_error: string | null; last_sync_at: string | null; created_at: string;
}
export interface MailMessageRow {
  id: string; folder: string; subject: string; from_address: string; to_addresses: string[]; cc_addresses: string[];
  snippet: string; received_at: string; is_read: boolean; has_attachments: boolean;
}
export interface MailMessage extends MailMessageRow { body_text: string; body_html: string | null; attachments: { id: string; filename: string; mime_type: string; size_bytes: number }[] }
export interface MailSyncLogRow { id: string; kind: 'connect' | 'sync' | 'send'; status: 'ok' | 'error'; detail: string; created_at: string }
export interface MailSharedInbox { id: string; name: string; address: string; members: string[]; open_count: number }
export interface MailSharedItem {
  id: string; subject: string; from_address: string; body_text: string; received_at: string;
  state: 'open' | 'claimed' | 'done'; claimed_by: string | null; claimed_at: string | null; note: string;
}

export const useMailModule = () => useQuery({ queryKey: ['mailbox', 'module'], queryFn: () => api.get<MailModuleState>('/mailbox/module'), retry: false });
export const useSetMailModule = () => {
  const qc = useQueryClient();
  return useMutation<MailModuleState, ApiError, { enabled: boolean; reason: string; version: number }>({
    mutationFn: ({ enabled, reason, version }) => api.put('/mailbox/module', { body: { enabled, reason }, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
};

export const useMailAccount = () =>
  useQuery({ queryKey: ['mailbox', 'account'], queryFn: () => api.get<MailAccount | null>('/mailbox/account'), retry: false });
export const useConnectMail = () => {
  const qc = useQueryClient();
  return useMutation<MailAccount, ApiError, { provider: string; email_address: string; display_name: string; config: Record<string, unknown>; secret: string }>({
    mutationFn: (b) => api.put('/mailbox/account', { body: b }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
};
export const useDisconnectMail = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, void>({
    mutationFn: () => api.del('/mailbox/account'),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
};
export const useMailSync = () => {
  const qc = useQueryClient();
  return useMutation<{ stored: number; status: string }, ApiError, void>({
    mutationFn: () => api.post('/mailbox/sync'),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
};

export const useMailMessages = (folder: string) =>
  useQuery({ queryKey: ['mailbox', 'messages', folder], queryFn: () => api.get<MailMessageRow[]>('/mailbox/messages', { query: { folder } }), retry: false });
export const useMailMessage = (id: string | null) =>
  useQuery({ queryKey: ['mailbox', 'message', id], enabled: !!id, queryFn: () => api.get<MailMessage | null>(`/mailbox/messages/${id}`), retry: false });
export const useMailMarkRead = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; read: boolean }>({
    mutationFn: ({ id, read }) => api.post(`/mailbox/messages/${id}/read`, { body: { read } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
};
export const useMailSend = () =>
  useMutation<{ sent: boolean }, ApiError, { to: string; subject: string; body_text: string }>({ mutationFn: (b) => api.post('/mailbox/send', { body: b }) });
export const useMailSyncLog = () =>
  useQuery({ queryKey: ['mailbox', 'sync-log'], queryFn: () => api.get<MailSyncLogRow[]>('/mailbox/sync-log'), retry: false });

export const useMailShared = () => useQuery({ queryKey: ['mailbox', 'shared'], queryFn: () => api.get<MailSharedInbox[]>('/mailbox/shared'), retry: false });
export const useMailSharedSave = () => {
  const qc = useQueryClient();
  return useMutation<MailSharedInbox[], ApiError, { id: string | null; name: string; address: string; members: string[]; reason: string }>({
    mutationFn: (b) => api.put('/mailbox/shared', { body: b }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
};
export const useMailSharedItems = (inbox: string | null, state?: string) =>
  useQuery({
    queryKey: ['mailbox', 'shared-items', inbox, state ?? ''],
    enabled: !!inbox,
    queryFn: () => api.get<MailSharedItem[]>(`/mailbox/shared/${inbox}/items`, { query: { state } }),
    retry: false,
  });
export const useMailSharedClaim = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, string>({
    mutationFn: (id) => api.post(`/mailbox/shared/items/${id}/claim`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
};
export const useMailSharedDone = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; note: string }>({
    mutationFn: ({ id, note }) => api.post(`/mailbox/shared/items/${id}/done`, { body: { note } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
};
