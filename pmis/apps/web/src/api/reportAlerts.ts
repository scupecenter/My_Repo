import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export interface AlertHit {
  id: string;
  alert_key: string;
  value: Record<string, unknown>;
  status: 'active' | 'pending' | 'muted' | 'throttled' | 'rate_limited';
  recipients: string[];
  evaluated_at: string;
  muted_until: string | null;
  note: string | null;
}
export interface OpenAlert { alert_key: string; report_key: string; status: string; evaluated_at: string; muted_until: string | null }
export interface InstantAlertsSettings {
  version: number;
  enabled: boolean;
  rate_limit_per_recipient_per_hour: number;
  default_dwell_seconds: number;
  default_cooldown_seconds: number;
  updated_at: string | null;
  updated_by: string | null;
}

/** C1-6 (10281): instant (event-driven) report alerts. The live strip polls the open hits every 30 seconds; the SSE feed at /reports/alerts/stream carries the same feed live. */
export const useOpenAlerts = () =>
  useQuery({ queryKey: ['openAlerts'], queryFn: () => api.get<{ items: OpenAlert[] }>('/reports/alerts/open'), refetchInterval: 30_000 });

export const useAlertHits = (reportKey: string) =>
  useQuery({ queryKey: ['alertHits', reportKey], queryFn: () => api.get<{ items: AlertHit[] }>(`/reports/alerts/hits?reportKey=${encodeURIComponent(reportKey)}`).then((r) => r.items) });

export const useEvaluateAlert = (alertKey: string) => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, { report_key: string; value?: Record<string, unknown>; title: string; dwell_seconds?: number; cooldown_seconds?: number }>({
    mutationFn: (body) => api.post(`/reports/alerts/${encodeURIComponent(alertKey)}/evaluate`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['openAlerts'] }); void qc.invalidateQueries({ queryKey: ['alertHits'] }); },
  });
};

export const useMuteAlert = (alertKey: string) => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, { until: string; reason: string }>({
    mutationFn: (body) => api.post(`/reports/alerts/${encodeURIComponent(alertKey)}/mute`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['openAlerts'] }),
  });
};

export const useSubscribeAlert = (alertKey: string) => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, { report_key: string }>({
    mutationFn: (body) => api.post(`/reports/alerts/${encodeURIComponent(alertKey)}/subscribe`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['openAlerts'] }),
  });
};

export const useAlertSettings = () =>
  useQuery({ queryKey: ['instantAlertSettings'], queryFn: () => api.get<InstantAlertsSettings>('/reports/alerts/settings') });

export const useSetAlertSettings = () => {
  const qc = useQueryClient();
  return useMutation<InstantAlertsSettings, ApiError, { version: number; enabled: boolean; rate_limit_per_recipient_per_hour: number; default_dwell_seconds: number; default_cooldown_seconds: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/reports/alerts/settings', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['instantAlertSettings'] }),
  });
};
