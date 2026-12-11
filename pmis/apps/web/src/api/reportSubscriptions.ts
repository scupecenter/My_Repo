import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** C1-12 (migration 10303): self-subscribe to a scheduled report; unsubscribe from the mail. */

export interface Subscription {
  id: string;
  user_id: string;
  schedule_id: string;
  channel: string;
  paused: boolean;
  schedule_name: string | null;
  created_at: string;
}

export const useMySubscriptions = () =>
  useQuery({ queryKey: ['mySubscriptions'], queryFn: () => api.get<{ items: Subscription[] }>('/reports/subscriptions/mine') });

export function useSubscribe() {
  const qc = useQueryClient();
  return useMutation<Subscription, ApiError, { schedule_id: string; channel?: 'mail' | 'in_app' }>({
    mutationFn: (body) => api.post('/reports/subscriptions', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['mySubscriptions'] }),
  });
}

export function useSetSubscriptionPaused() {
  const qc = useQueryClient();
  return useMutation<Subscription, ApiError, { id: string; paused: boolean }>({
    mutationFn: ({ id, paused }) => api.post(`/reports/subscriptions/${id}/${paused ? 'pause' : 'resume'}`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['mySubscriptions'] }),
  });
}

export function useUnsubscribeMine() {
  const qc = useQueryClient();
  return useMutation<{ unsubscribed: true }, ApiError, string>({
    mutationFn: (id) => api.del(`/reports/subscriptions/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['mySubscriptions'] }),
  });
}

export function usePublicUnsubscribe(token: string) {
  return useQuery({
    queryKey: ['unsubscribe', token],
    queryFn: () => api.get<{ schedule_name: string | null; paused: boolean }>(`/reports/unsubscribe/${token}`),
  });
}

export function useDoPublicUnsubscribe() {
  return useMutation<{ done: true; action: string }, ApiError, { token: string; action: 'unsubscribe' | 'pause' }>({
    mutationFn: ({ token, action }) => api.post(`/reports/unsubscribe/${token}`, { body: { action } }),
  });
}
