import { useQuery } from '@tanstack/react-query';
import { api } from './client';

export type DeliveryChannel = 'in_app' | 'push' | 'mail' | 'webhook';
export type DeliveryStatus = 'queued' | 'sent' | 'failed' | 'skipped';
export interface DeliveryRow { id: string; notification_id: string; kind: string; title: string; user: { display_name?: string } | null; channel: DeliveryChannel; status: DeliveryStatus; attempts: number; next_attempt_at: string | null; last_error: string | null; created_at: string; updated_at: string }
export interface NotificationDeliveries { counts: { channel: DeliveryChannel; status: DeliveryStatus; count: number }[]; items: DeliveryRow[] }

/** U-04 (contract 0.15.4430): did a notification reach the person, per channel. Read only. */
export const useNotificationDeliveries = (channel: string, status: string) =>
  useQuery({ queryKey: ['notification-deliveries', channel, status], queryFn: () => api.get<NotificationDeliveries>('/admin/notification-deliveries', { query: { channel: channel || undefined, status: status || undefined, limit: 50 } }) });
