import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';
import { mobileMailRows, type MobileMailProvider, type MobileMailRow } from '../../../connectmobile/src/mail';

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

export const useMailProviderRows = (locale: string) =>
  useQuery<MobileMailRow[]>({
    queryKey: ['mailbox', 'provider-rows', locale],
    queryFn: async () => mobileMailRows(
      await api.get<{ providers?: MobileMailProvider[] }>('/mail/providers/mobile-summary'), locale),
    retry: false,
  });

export const useMailAccount = () =>
  useQuery({ queryKey: ['mailbox', 'account'], queryFn: () => api.get<MailAccount | null>('/mailbox/account'), retry: false });
export const useConnectMail = () => {
  const qc = useQueryClient();
  return useMutation<MailAccount, ApiError, { provider: string; email_address: string; display_name: string; config: Record<string, unknown>; secret: string; smtp_secret?: string; client_secret?: string }>({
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
export interface MailPubsubSettings { audience: string; service_account: string }
export const useMailPubsub = () =>
  useQuery({ queryKey: ['mailbox', 'pubsub'], queryFn: () => api.get<MailPubsubSettings>('/mailbox/pubsub'), retry: false });
export const useSaveMailPubsub = () => {
  const qc = useQueryClient();
  return useMutation<MailPubsubSettings, ApiError, { audience: string; service_account: string; reason: string }>({
    mutationFn: (b) => api.put('/mailbox/pubsub', { body: b }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mailbox', 'pubsub'] }),
  });
};
export const useMailTestConnection = () => {
  const qc = useQueryClient();
  return useMutation<MailAccount, ApiError, void>({
    mutationFn: () => api.post('/mailbox/account/test'),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
};
export interface MailDeliveryRow { id: string; kind: string; status: string; attempts: number; detail: string; created_at: string }
export const useMailDeliveryLog = () =>
  useQuery({ queryKey: ['mailbox', 'delivery-log'], queryFn: () => api.get<MailDeliveryRow[]>('/mailbox/delivery-log'), retry: false });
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
