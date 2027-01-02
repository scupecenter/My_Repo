import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** C1-9 (migration 10300): the version register and archive of scheduled PMO packs. */

export interface PackVersion {
  id: string;
  pack_key: string;
  version_no: number;
  as_of: string;
  scope: string;
  scope_ref: string | null;
  kind: string;
  format: string;
  owner_id: string | null;
  snapshot?: Record<string, unknown>;
  created_at: string;
}

export interface PackChange {
  path: string;
  before: number | null;
  after: number | null;
  change: number | null;
  pct_change: number | null;
  major: boolean;
}

interface PackDiff {
  pack_key: string;
  version_a: number;
  version_b: number;
  as_of_a: string | null;
  as_of_b: string | null;
  major_threshold_pct: number;
  changes: PackChange[];
  summary: { total: number; major: number; top: PackChange[]; truncated: boolean; full_list: 'changes' };
}

interface PackArchiveFilters {
  scope?: string;
  kind?: string;
  from?: string;
  to?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export const usePackVersions = (packKey: string) =>
  useQuery({ queryKey: ['packVersions', packKey], queryFn: () => api.get<{ pack_key: string; versions: PackVersion[] }>(`/reports/packs/versions?pack_key=${encodeURIComponent(packKey)}`), enabled: packKey.length > 0 });

export const usePackCompare = (packKey: string, a: number | null, b: number | null) =>
  useQuery({ queryKey: ['packCompare', packKey, a, b], queryFn: () => api.get<PackDiff>(`/reports/packs/compare?pack_key=${encodeURIComponent(packKey)}&a=${a}&b=${b}`), enabled: packKey.length > 0 && a !== null && b !== null && a !== b });

export const usePackArchive = (filters: PackArchiveFilters) =>
  useQuery({
    queryKey: ['packArchive', filters],
    queryFn: () => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== '') q.set(k, String(v));
      const suffix = q.toString();
      return api.get<{ total: number; resend_enabled: boolean; items: PackVersion[] }>(`/reports/packs/archive${suffix ? `?${suffix}` : ''}`);
    },
  });

export const usePackVersion = (packKey: string, version: number | null) =>
  useQuery({ queryKey: ['packVersion', packKey, version], queryFn: () => api.get<PackVersion>(`/reports/packs/versions/${encodeURIComponent(packKey)}/${version}`), enabled: packKey.length > 0 && version !== null });

export function useResendPack() {
  const qc = useQueryClient();
  return useMutation<{ job: Record<string, unknown>; version_no: number; pack_key: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/reports/packs/archive/${id}/resend`, { body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['packArchive'] }); },
  });
}
