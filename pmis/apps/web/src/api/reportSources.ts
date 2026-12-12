import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export interface ReportSource {
  key: string;
  kind: 'register' | 'pmo';
  source: string;
  name_en: string;
  name_ar: string | null;
  description: string;
  module_key: string;
  certified: boolean;
  hidden: boolean;
  rows: number | null;
  updated_at: string | null;
  available: boolean;
  dependency: string | null;
  metric_keys: string[];
}

export interface ReportLibraryEntry { report_key: string; label: string; created_at?: string; viewed_at?: string }

export interface ReportLibrary {
  sources: ReportSource[];
  favourites: ReportLibraryEntry[];
  recent: ReportLibraryEntry[];
}

/** GET /exports/sources?q= (migration 0897): the data-source index. */
export const useReportSources = (q = '') => useQuery({
  queryKey: ['reportSources', q],
  queryFn: () => api.get<{ items: ReportSource[] }>('/exports/sources', { query: q ? { q } : {} }).then((r) => r.items),
});

/** GET /exports/library?q= (migration 0897): sources, favourites and recent in one call. */
export const useExportsLibrary = (q = '') => useQuery({
  queryKey: ['reportLibrary', q],
  queryFn: () => api.get<ReportLibrary>('/exports/library', { query: q ? { q } : {} }),
});

export const useSetReportFavourite = () => {
  const qc = useQueryClient();
  return useMutation<ReportLibraryEntry[], ApiError, { report_key: string; favourite: boolean; label?: string }>({
    mutationFn: (body) => api.post('/exports/library/favourite', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['reportLibrary'] }),
  });
};

export const useTouchReportRecent = () => {
  const qc = useQueryClient();
  return useMutation<ReportLibraryEntry[], ApiError, { report_key: string; label: string }>({
    mutationFn: (body) => api.post('/exports/library/recent', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['reportLibrary'] }),
  });
};
