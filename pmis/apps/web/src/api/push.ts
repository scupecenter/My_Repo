import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

interface MyPush { enabled: boolean; public_key: string | null; count: number; this_browser: boolean }
interface PushAdminStatus { enabled: boolean; subscriptions: number; users: number; last_pushed_at: string | null }
export interface MyPush { enabled: boolean; public_key: string | null; count: number; this_browser: boolean }
export interface PushAdminStatus { enabled: boolean; subscriptions: number; users: number; last_pushed_at: string | null }
/** 0.15.9496 (AUTO-ACT): the registration status of what Web Push delivery needs; booleans and identities, never the keys. */
export interface PushProvidersStatus {
  webpush: { enabled: boolean };
  firebase: { registered: boolean; project_id: string | null };
  supabase: { registered: boolean; url: string | null };
}

/** 0.15.156: Web Push of the signed-in person's own browsers. Off until the server has its VAPID keys. */
export const useMyPush = (endpoint: string | null) => useQuery({
  queryKey: ['myPush', endpoint],
  queryFn: () => api.get<MyPush>('/me/push', { query: { endpoint: endpoint ?? undefined } }),
});
export const useAdminWebPush = () => useQuery({ queryKey: ['adminWebPush'], queryFn: () => api.get<PushAdminStatus>('/admin/web-push') });
export interface WebPushTestSend { ok: boolean; browsers: number; sent: number; failed: number; detail: string }
export const useWebPushTestSend = () => useMutation<WebPushTestSend, ApiError, void>({
  mutationFn: () => api.post<WebPushTestSend>('/admin/web-push/test-send', { body: {} }),
});
export const useAdminPushProviders = () => useQuery({ queryKey: ['adminPushProviders'], queryFn: () => api.get<PushProvidersStatus>('/admin/push-providers') });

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

interface PushSubscriptionRow { id: string; user_id: string; user_name: string;
  endpoint_host: string; user_agent: string | null; created_at: string;
  last_pushed_at: string | null; failed_count: number }
export const useGenerateVapid = () => {
  const qc = useQueryClient();
  return useMutation<{ enabled: boolean; public_key: string; subject: string }, ApiError,
    { subject: string; sender_name?: string; reason: string; version?: number }>({
    mutationFn: (body) => api.post('/admin/web-push/generate', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['adminWebPush'] });
      void qc.invalidateQueries({ queryKey: ['transportSetting', 'vapid'] }); },
  });
};
export const useTestPush = () => useMutation<{ sent: number; failed: number; browsers: number }, ApiError, void>({
  mutationFn: () => api.post('/admin/web-push/test'),
});
export const usePushSubscriptions = () => useQuery({
  queryKey: ['pushSubscriptions'],
  queryFn: () => api.get<{ items: PushSubscriptionRow[]; total: number }>('/admin/web-push/subscriptions'),
});
export const useDeletePushSubscription = () => {
  const qc = useQueryClient();
  return useMutation<{ removed: number }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.del(`/admin/web-push/subscriptions/${id}`, { body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['pushSubscriptions'] });
      void qc.invalidateQueries({ queryKey: ['adminWebPush'] }); },
  });
};
