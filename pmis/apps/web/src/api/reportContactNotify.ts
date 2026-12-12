import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

export interface ContactNoticeSettings {
  notify_sender_summary: boolean;
  test_send_enabled: boolean;
  enabled: boolean;
  version: number;
}

export interface ContactSummary {
  delivery_id: string;
  report_key: string;
  sent: number;
  failed: number;
  pending: number;
  tests: number;
  failed_contacts: { contact_name: string; company_name: string; address: string; error: string | null }[];
  summary_notified: boolean;
  notified?: boolean;
  reason?: string;
}

export interface FailedContact {
  row_id: string;
  contact_name: string;
  company_name: string;
  address: string;
  error: string | null;
}

/** Sender summary + test send for company-contact notifications (C1-16, migration 10323). */
export const useContactNotifySettings = (enabled = true) =>
  useQuery({
    queryKey: ['report-contact-notify-settings'],
    enabled,
    retry: false,
    queryFn: () => api.get<ContactNoticeSettings>('/reports/contact-notify/settings'),
  });

export const useContactSummary = (deliveryId: string, enabled = true) =>
  useQuery({
    queryKey: ['report-contact-summary', deliveryId],
    enabled: enabled && deliveryId.length > 0,
    retry: false,
    queryFn: () => api.get<ContactSummary>(`/reports/contact-notify/deliveries/${deliveryId}/summary`),
  });

export const useNotifyContactSummary = (deliveryId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ContactSummary>(`/reports/contact-notify/deliveries/${deliveryId}/summary/notify`, { body: {} }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-contact-summary', deliveryId] }),
  });
};

export const useTestSend = (reportKey: string) =>
  useMutation({
    mutationFn: (body: { contact_id: string; report_name: string; as_of: string; note?: string }) =>
      api.post<{ row_id: string; status: string; delivery_id: string }>(`/reports/contact-notify/${reportKey}/test-send`, { body }),
  });

export const useRetryFailedContacts = (deliveryId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { report_name: string; as_of: string; note?: string }) =>
      api.post<{ retried: number; results: { row_id: string; status: string }[] }>(
        `/reports/contact-notify/deliveries/${deliveryId}/retry-failed`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-contact-summary', deliveryId] }),
  });
};
