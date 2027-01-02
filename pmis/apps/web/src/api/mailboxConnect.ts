import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/**
 * CON-10: two-click mailbox connect (admin mail app + user Connect button).
 * Door-redesign (engines guard 10, no baseline raise): app state rides
 * GET/PUT /mailbox/module, alerts ride GET /mailbox/account, connect-start
 * and alert-ack ride PUT /mailbox/account. Only the provider callback is
 * its own door (GET /mailbox/oauth/callback, signed-in same user).
 */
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
  useQuery({
    queryKey: ['mailbox', 'oauth-apps'], retry: false,
    queryFn: async () => {
      const m = await api.get<{ oauth_apps?: MailOAuthApp[] }>('/mailbox/module');
      return { apps: m.oauth_apps ?? [] };
    },
  });

export function useSaveMailOAuthApp() {
  const qc = useQueryClient();
  return useMutation<{ apps: MailOAuthApp[] }, ApiError, {
    provider: string; tenant_id?: string; client_id: string; client_secret?: string;
    sync_interval_minutes: number; enabled: boolean; reason: string;
  }>({
    mutationFn: (body) => api.put('/mailbox/module', { body: { oauth_app: body } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
}

export const useMailOAuthAlerts = () =>
  useQuery({
    queryKey: ['mailbox', 'oauth-alerts'], retry: false,
    queryFn: async () => {
      const a = await api.get<{ oauth_alerts?: MailOAuthAlert[] } | null>('/mailbox/account');
      return { items: a?.oauth_alerts ?? [] };
    },
  });

export function useAckMailOAuthAlert() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, number>({
    mutationFn: (id) => api.put('/mailbox/account', { body: { ack_alert_id: id } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['mailbox'] }),
  });
}

/** Press Connect: the server builds the consent URL (code + PKCE); we only open it. */
export async function startMailboxConnect(provider: 'microsoft' | 'google'): Promise<void> {
  const redirectUri = `${window.location.origin}/api/v1/mailbox/oauth/callback`;
  const r = await api.put<{ authorize_url: string }>('/mailbox/account', {
    body: { connect_via: 'oauth', provider, redirect_uri: redirectUri },
  });
  window.location.assign(r.authorize_url);
}
