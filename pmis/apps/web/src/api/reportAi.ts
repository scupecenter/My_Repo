import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

interface AiSource {
  entity: string;
  id: string;
  display: string;
}

interface ReportAiOutput {
  id: string;
  feature: 'report_summary' | 'report_anomaly' | 'report_variance' | 'report_nl_query';
  report_view_id: string | null;
  report_name: string | null;
  scope: Record<string, unknown>;
  output_text: string;
  model: string;
  provider: string;
  ai_call_id: string | null;
  sources: AiSource[];
  status: 'draft' | 'confirmed' | 'sent' | 'delivered' | 'discarded';
  grounding: 'system_data_only' | 'report_definition_only';
  created_by: string;
  created_by_name: string;
  created_at: string;
  confirmed_by: string | null;
  confirmed_at: string | null;
  sent_at: string | null;
}

interface ReportAiAnomaly {
  id: string;
  metric_key: string;
  as_of: string;
  observed_value: number | null;
  expected_low: number | null;
  expected_high: number | null;
  severity: 'info' | 'warning' | 'high';
  status: 'open' | 'acknowledged' | 'dismissed';
  ai_output_id: string | null;
  created_at: string;
}

interface ReportAiSettings {
  kill_switch: boolean;
  require_confirmation: boolean;
  summary_max_chars: number;
  anomaly_bands: Record<string, { low: number; high: number; severity: 'info' | 'warning' | 'high' }>;
  version: number;
  can_edit: boolean;
}

/** Report AI and conversational customized reports (0.15.11721): 11720 engine consumed, no parallel AI. */
export const useReportAiOutputs = (enabled = true) =>
  useQuery({
    queryKey: ['report-ai-outputs'],
    enabled,
    retry: false,
    queryFn: () => api.get<{ items: ReportAiOutput[] }>('/reports/ai/outputs').then((r) => r.items),
  });

export const useReportAiAnomalies = (enabled = true) =>
  useQuery({
    queryKey: ['report-ai-anomalies'],
    enabled,
    retry: false,
    queryFn: () => api.get<{ items: ReportAiAnomaly[] }>('/reports/ai/anomalies').then((r) => r.items),
  });

export const useReportAiSettings = (enabled = true) =>
  useQuery({
    queryKey: ['report-ai-settings'],
    enabled,
    retry: false,
    queryFn: () => api.get<ReportAiSettings>('/reports/ai/settings'),
  });

/** Direct activation: the admin saves kill switch, confirmation rule, summary length and anomaly bands from the UI (reason + If-Match version, like the other settings screens); no code or database edit is needed. */
export const useReportAiSettingsSave = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ version, ...body }: { version: number; kill_switch: boolean; require_confirmation: boolean; summary_max_chars: number; anomaly_bands: ReportAiSettings['anomaly_bands']; reason: string }) =>
      api.put<ReportAiSettings>('/reports/ai/settings', { body, version }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-ai-settings'] }),
  });
};

export const useReportAiAnomalyScan = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ status: string; checked: number }>('/reports/ai/anomaly-scan', { body: {} }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-ai-anomalies'] }),
  });
};

export const useReportAiAnomalyAction = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: 'acknowledge' | 'dismiss'; reason: string }) =>
      api.post(`/reports/ai/anomalies/${id}/${action}`, { body: { reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-ai-anomalies'] }),
  });
};

export const useReportAiSummary = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { report_view_id: string; metric_keys?: string[] }) =>
      api.post<{ output_id: string; text: string; sources: AiSource[]; status: string; grounding: string }>('/reports/ai/summary', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-ai-outputs'] }),
  });
};

export const useReportAiVariance = () =>
  useMutation({
    mutationFn: (body: { metric_key: string }) =>
      api.post<{ output_id: string; text: string; sources: AiSource[] }>('/reports/ai/variance', { body }),
  });

export const useReportAiConfirm = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post(`/reports/ai/outputs/${id}/confirm`, { body: { reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-ai-outputs'] }),
  });
};

export const useReportAiSend = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post(`/reports/ai/outputs/${id}/send`, { body: { reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-ai-outputs'] }),
  });
};

export const useReportConversationCreate = () => useMutation({
  mutationFn: (body: { report_key?: string; message?: string; lang?: 'ar' | 'en' }) =>
    api.post<Record<string, unknown>>('/reports/ai/conversations', { body }),
});
export const useReportConversationTurn = () => useMutation({
  mutationFn: ({ id, message, lang }: { id: string; message: string; lang?: 'ar' | 'en' }) =>
    api.post<Record<string, unknown>>(`/reports/ai/conversations/${id}/turns`, { body: { message, lang } }),
});
export const useReportConversationSave = () => useMutation({
  mutationFn: ({ id, name, shared }: { id: string; name?: string; shared?: boolean }) =>
    api.post<Record<string, unknown>>(`/reports/ai/conversations/${id}/save`, { body: { name, shared } }),
});
