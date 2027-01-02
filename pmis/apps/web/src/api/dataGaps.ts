import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, downloadFile } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type DataGapsSettings = S['DataGapsSettings'];
export type DataGapRule = S['DataGapRule'];
export type DataGapFinding = S['DataGapFinding'];
export type DataGapScan = S['DataGapScan'];
export type DataGapSummary = S['DataGapSummary'];
export interface DataGapPage<T> { items: T[]; total?: number; limit: number; has_more: boolean; next_cursor: string | null }

export const DATA_GAP_DOMAINS = ['sites', 'task_instances', 'register_records', 'register_links', 'document_slots', 'document_files', 'site_gate_state', 'approvals', 'users', 'assignments'] as const;
export const DATA_GAP_RULE_TYPES = ['required_missing', 'stale', 'inconsistent', 'orphan_link', 'expired', 'unassigned', 'overdue'] as const;
export const DATA_GAP_STATUSES = ['open', 'acknowledged', 'snoozed', 'resolved', 'waived'] as const;
export const DATA_GAP_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;

export const useDataGapsSettings = () => useQuery({ queryKey: ['data-gaps-settings'], queryFn: () => api.get<DataGapsSettings>('/settings/data-gaps') });
export const useSetDataGapsSettings = () => {
  const qc = useQueryClient();
  return useMutation<DataGapsSettings, ApiError, { version: number } & Record<string, unknown>>({
    mutationFn: ({ version, ...body }) => api.put('/settings/data-gaps', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['data-gaps-settings'] }); },
  });
};
export const useDataGapRules = () => useQuery({
  queryKey: ['data-gaps-rules'],
  queryFn: () => api.get<{ items: DataGapRule[]; domains: string[]; rule_types: string[]; can_edit: boolean }>('/settings/data-gaps/rules'),
});
export const useSaveDataGapRule = () => {
  const qc = useQueryClient();
  return useMutation<DataGapRule, ApiError, { id: string | null; version: number } & Record<string, unknown>>({
    mutationFn: ({ id, version, ...body }) => (id
      ? api.put(`/settings/data-gaps/rules/${id}`, { version, body })
      : api.post('/settings/data-gaps/rules', { body })),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['data-gaps-rules'] }); },
  });
};
export interface FindingFilters { status?: string; domain?: string; rule_type?: string; severity?: string; q?: string; cursor?: string }
export const useDataGapFindings = (f: FindingFilters) => useQuery({
  queryKey: ['data-gaps-findings', f],
  queryFn: () => api.get<DataGapPage<DataGapFinding>>('/settings/data-gaps/findings', { query: { ...f, limit: 50 } }),
});
export const useDataGapFindingAct = () => {
  const qc = useQueryClient();
  return useMutation<DataGapFinding, ApiError, { id: string; version: number } & Record<string, unknown>>({
    mutationFn: ({ id, version, ...body }) => api.post(`/settings/data-gaps/findings/${id}/act`, { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['data-gaps-findings'] });
      void qc.invalidateQueries({ queryKey: ['data-gaps-summary'] });
    },
  });
};
export const useDataGapScans = (cursor?: string) => useQuery({
  queryKey: ['data-gaps-scans', cursor],
  queryFn: () => api.get<DataGapPage<DataGapScan>>('/settings/data-gaps/scans', { query: { limit: 20, ...(cursor ? { cursor } : {}) } }),
});
export const useRequestDataGapScan = () => {
  const qc = useQueryClient();
  return useMutation<{ scan_id: string; status: string }, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.post('/settings/data-gaps/scans', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['data-gaps-scans'] }); },
  });
};
export const useDataGapSummary = () => useQuery({
  queryKey: ['data-gaps-summary'],
  queryFn: () => api.get<DataGapSummary>('/dashboard/data-gaps'),
});
export const downloadDataGapsCsv = (f: FindingFilters) => downloadFile('/settings/data-gaps/findings/export.csv', {
  status: f.status, domain: f.domain, rule_type: f.rule_type, severity: f.severity, q: f.q,
});
