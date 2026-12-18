import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** M5 (migration 2200): the Mail section. Types come from contracts/openapi.yaml (npm run gen:api). */
export type MailModuleState = components['schemas']['MailModule'];
export type MailAccount = components['schemas']['MailAccount'];
export type MailMessageRow = components['schemas']['MailMessageRow'];
export type MailMessage = components['schemas']['MailMessage'];
export type MailSyncLogRow = components['schemas']['MailSyncLogRow'];
export type MailSharedInbox = components['schemas']['MailSharedInbox'];
export type MailSharedItem = components['schemas']['MailSharedItem'];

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
  return useMutation<MailAccount, ApiError, { provider: string; email_address: string; display_name: string; config: Record<string, unknown>; secret: string; smtp_secret?: string }>({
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

/** TEST2-35: Settings > Mail > On-prem mail hosts (exact hosts allowed to resolve privately). */
export interface MailHostAllowlist {
  hosts: string[];
  effective: { host: string; source: 'settings' | 'environment' }[];
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
}
export const useMailHostAllowlist = () =>
  useQuery({ queryKey: ['mailbox', 'host-allowlist'], queryFn: () => api.get<MailHostAllowlist>('/settings/mail-host-allowlist'), retry: false });
export const useSaveMailHostAllowlist = () => {
  const qc = useQueryClient();
  return useMutation<MailHostAllowlist, ApiError, { hosts: string[]; reason: string; version: number }>({
    mutationFn: ({ hosts, reason, version }) => api.put('/settings/mail-host-allowlist', { body: { hosts, reason }, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mailbox', 'host-allowlist'] }),
  });
};
