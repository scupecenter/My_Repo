import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** CON-10: two-click mailbox connect (admin mail app + user Connect button). */
export interface MailOAuthApp {
  provider: 'microsoft' | 'google';
  tenant_id: string | null;
  client_id: string;
  has_secret: boolean;
  sync_interval_minutes: number;
  enabled: boolean;
}
export interface MailOAuthAlert {
  id: number;
  provider: string;
  kind: 'connected' | 'revoked' | 'sync_failed';
  detail: string;
  created_at: string;
}

export const useMailOAuthApps = () =>
  useQuery({ queryKey: ['mailbox', 'oauth-apps'], retry: false, queryFn: () => api.get<{ apps: MailOAuthApp[] }>('/mailbox/oauth/app') });

export function useSaveMailOAuthApp() {
  const qc = useQueryClient();
  return useMutation<{ apps: MailOAuthApp[] }, ApiError, {
    provider: string; tenant_id?: string; client_id: string; client_secret?: string;
    sync_interval_minutes: number; enabled: boolean; reason: string;
  }>({
    mutationFn: (body) => api.put('/mailbox/oauth/app', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
}

export const useMailOAuthAlerts = () =>
  useQuery({ queryKey: ['mailbox', 'oauth-alerts'], retry: false, queryFn: () => api.get<{ items: MailOAuthAlert[] }>('/mailbox/oauth/alerts') });

export function useAckMailOAuthAlert() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, number>({
    mutationFn: (id) => api.post(`/mailbox/oauth/alerts/${id}/ack`),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
}

/** Press Connect: the server builds the consent URL (code + PKCE); we only open it. */
export async function startMailboxConnect(provider: 'microsoft' | 'google'): Promise<void> {
  const redirectUri = `${window.location.origin}/api/v1/mailbox/oauth/callback`;
  const r = await api.post<{ authorize_url: string }>('/mailbox/oauth/start', {
    body: { provider, redirect_uri: redirectUri },
  });
  window.location.assign(r.authorize_url);
}
