import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export interface MyPush { enabled: boolean; public_key: string | null; count: number; this_browser: boolean }
export interface PushAdminStatus { enabled: boolean; subscriptions: number; users: number; last_pushed_at: string | null }

/** 0.15.156: Web Push of the signed-in person's own browsers. Off until the server has its VAPID keys. */
export const useMyPush = (endpoint: string | null) => useQuery({
  queryKey: ['myPush', endpoint],
  queryFn: () => api.get<MyPush>('/me/push', { query: { endpoint: endpoint ?? undefined } }),
});
export const useAdminWebPush = () => useQuery({ queryKey: ['adminWebPush'], queryFn: () => api.get<PushAdminStatus>('/admin/web-push') });

export const usePushSubscribe = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { endpoint: string; keys: { p256dh: string; auth: string }; user_agent?: string }>({
    mutationFn: (body) => api.post('/me/push/subscribe', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['myPush'] }); },
  });
};
export const usePushUnsubscribe = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { endpoint: string }>({
    mutationFn: (body) => api.post('/me/push/unsubscribe', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['myPush'] }); },
  });
};

/** The base64url public key as the bytes the browser wants. */
export function keyBytes(b64: string): Uint8Array {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
export const pushSupported = (): boolean => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;

export interface PushProviderState {
  enabled: boolean; app_id: string; has_secret: boolean;
  field_mapping: Record<string, string>; conflict_policy: string;
}
export type PushProviders = Record<'expo' | 'onesignal', PushProviderState>;
export const usePushProviders = () => useQuery({
  queryKey: ['pushProviders'], queryFn: () => api.get<PushProviders>('/admin/push-providers'),
});
export const useSavePushProvider = () => {
  const qc = useQueryClient();
  return useMutation<PushProviders, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.put('/admin/push-providers', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['pushProviders'] }); },
  });
};
export const useTestPushProvider = () => useMutation<Record<string, unknown>, ApiError, Record<string, unknown>>({
  mutationFn: (body) => api.post('/admin/push-providers/test', { body }),
});
export const useDeletePushProvider = () => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.del('/admin/push-providers', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['pushProviders'] }); },
  });
};
export const useSyncPushProviders = () => useMutation<Record<string, unknown>, ApiError, Record<string, unknown>>({
  mutationFn: (body) => api.post('/admin/push-providers/sync', { body }),
});
