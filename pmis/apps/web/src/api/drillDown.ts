import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { DrillFilter, DrillQuery } from '@/reports/drill-query';

/** C1-4 (migration 10263): advanced drill-down — level 2, cross-filter, tooltip, query editor. */
export interface RecordSummary {
  kind: string;
  id: string;
  name: string;
  state: string | null;
  updated_at: string | null;
  fields: { key: string; label: string; value: unknown }[];
  links: { total: number; groups: { group: string; register_key: string | null; count: number; truncated: boolean }[] } | null;
  health: { label: string; tone: string } | null;
  site_id: string | null;
  task_id: string | null;
  register_key: string | null;
}

export interface ReportViewState {
  report_id: string;
  cross_filters: DrillFilter[];
  saved_filter_sets: { name: string; filters: DrillFilter[] }[];
  cross_filter_off: string[];
  updated_at: string;
}

export interface SavedDrillQuery {
  id: string;
  report_id: string;
  name: string;
  query: DrillQuery;
  created_at: string;
  updated_at: string;
}

export interface DrillRunResult {
  report_id: string;
  register_key: string;
  columns: string[];
  rows: { entity_id: string; site_id: string | null; task_id: string | null; register_key: string; updated_at: string | null; values: Record<string, unknown> }[];
  count: number;
  limit: number;
  truncated: boolean;
}

export interface RelatedGroups {
  kind: string;
  groups: { group: string; register_key: string | null; count: number; truncated: boolean; items: { id: string; title: string; state: string | null; href: string | null }[] }[];
  depth: number;
}

export const useDrillOpen = () =>
  useMutation<RelatedGroups, ApiError, { report_id: string; kind: string; id: string; depth: number }>(
    { mutationFn: (body) => api.post('/reports/drill-down/open', { body }) },
  );

export const useRecordSummary = (kind: string | null, id: string | null, registerKey?: string | null) =>
  useQuery({
    queryKey: ['recordSummary', kind, id, registerKey ?? null],
    enabled: !!kind && !!id,
    staleTime: 60_000,
    queryFn: () =>
      api.get<RecordSummary>('/reports/drill-down/summary', {
        query: { kind: kind as string, id: id as string, ...(registerKey ? { register_key: registerKey } : {}) },
      }),
  });

export const useViewState = (reportId: string | null) =>
  useQuery({
    queryKey: ['reportViewState', reportId],
    enabled: !!reportId,
    queryFn: () =>
      api.get<ReportViewState | null>('/reports/drill-down/view-state', { query: { report_id: reportId as string } }),
  });

export const useSaveViewState = () => {
  const qc = useQueryClient();
  return useMutation<ReportViewState, ApiError, { report_id: string; cross_filters?: DrillFilter[]; saved_filter_sets?: { name: string; filters: DrillFilter[] }[]; cross_filter_off?: string[] }>({
    mutationFn: (body) => api.post('/reports/drill-down/view-state', { body }),
    onSettled: (_d, _e, v) => void qc.invalidateQueries({ queryKey: ['reportViewState', v.report_id] }),
  });
};

export const useDrillQueries = (reportId: string | null) =>
  useQuery({
    queryKey: ['drillQueries', reportId],
    enabled: !!reportId,
    queryFn: () =>
      api.get<SavedDrillQuery[]>('/reports/drill-down/queries', { query: { report_id: reportId as string } }),
  });

const useDrillQueryMutation = <TBody, TResult>(fn: (body: TBody) => Promise<TResult>, reportId: (v: TBody) => string | null) => {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TBody>({
    mutationFn: fn,
    onSettled: (_d, _e, v) => {
      const id = reportId(v);
      if (id) void qc.invalidateQueries({ queryKey: ['drillQueries', id] });
    },
  });
};

export const useSaveDrillQuery = () =>
  useDrillQueryMutation(
    (body: { id?: string; report_id: string; name: string; query: DrillQuery }) => api.post<SavedDrillQuery>('/reports/drill-down/queries', { body }),
    (v) => v.report_id,
  );

export const useDeleteDrillQuery = () =>
  useDrillQueryMutation(
    (body: { id: string; report_id: string }) => api.post<{ id: string; deleted: boolean }>(`/reports/drill-down/queries/${body.id}/delete`, { body: {} }),
    (v) => v.report_id,
  );

export const useRunDrillQuery = () =>
  useMutation<DrillRunResult, ApiError, { report_id: string; query: DrillQuery; filter?: string }>(
    { mutationFn: (body) => api.post('/reports/drill-down/query/run', { body }) },
  );

/** The related records of a register record (the existing read-only endpoint, L8). */
export interface RegisterRelatedGroup {
  direction: 'to' | 'from';
  register_key: string;
  field: string;
  total: number;
  offset: number;
  capped: boolean;
  items: { entity_id: string; record_id: string; record_type?: string | null; state: string; site_id?: string | null; title: string }[];
}

export const useRegisterRelated = (registerKey: string | null, entityId: string | null) =>
  useQuery({
    queryKey: ['registerRelated', registerKey, entityId],
    enabled: !!registerKey && !!entityId,
    queryFn: () =>
      api.get<{ groups: RegisterRelatedGroup[] }>(
        `/registers/${registerKey as string}/${entityId as string}/related`,
      ),
  });
