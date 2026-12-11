import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export interface SmsSettings {
  version: number;
  enabled: boolean;
  provider: string;
  sender_id: string;
  provider_secret_ref: string;
  monthly_cap_per_recipient: number;
  templates: { ar: string; en: string };
  updated_at: string | null;
  updated_by: string | null;
}
export interface SmsDelivery {
  id: string;
  phone: string;
  kind: string;
  template_key: string;
  status: 'pending' | 'sent' | 'failed';
  provider: string;
  error: string | null;
  created_at: string;
  sent_at: string | null;
}

/** C1-6 (10282): SMS as a channel of the central notifications unit. */
export const useSmsSettings = () =>
  useQuery({ queryKey: ['smsSettings'], queryFn: () => api.get<SmsSettings>('/notifications/sms/settings') });

export const useSetSmsSettings = () => {
  const qc = useQueryClient();
  return useMutation<SmsSettings, ApiError, { version: number; enabled: boolean; provider: string; sender_id: string; provider_secret_ref: string; monthly_cap_per_recipient: number; templates: { ar: string; en: string }; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/notifications/sms/settings', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['smsSettings'] }),
  });
};

export const useSmsOptIn = () =>
  useMutation<{ phone: string; opted_in: boolean; verified_at: string | null }, ApiError, { phone: string; opted_in: boolean }>({
    mutationFn: (body) => api.post('/notifications/sms/opt-in', { body }),
  });

export const useSmsTest = () => {
  const qc = useQueryClient();
  return useMutation<{ status: string; delivery_id: string; note: string }, ApiError, { phone: string; template_key: 'ar' | 'en' }>({
    mutationFn: (body) => api.post('/notifications/sms/test', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['smsDeliveries'] }),
  });
};

export const useSmsDeliveries = () =>
  useQuery({ queryKey: ['smsDeliveries'], queryFn: () => api.get<{ items: SmsDelivery[] }>('/notifications/sms/deliveries').then((r) => r.items) });
