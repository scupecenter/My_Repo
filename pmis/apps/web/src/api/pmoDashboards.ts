import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export interface PmoTile { key: string; board: 'portfolio' | 'intelligence' | 'project'; kind: string; widget_code?: string; metric_key?: string | null }
export interface PmoTemplate { key: string; title_en: string; title_ar?: string; base_board: 'portfolio' | 'intelligence' | 'project'; enabled: boolean; scopes: string[]; tiles: PmoTile[] }
export interface PmoTemplates { version: number; templates: PmoTemplate[]; updated_at: string | null; updated_by: string | null; can_edit: boolean }
export interface PmoDashboard { id: string; key: string; template_key: string; scope: string; definition: Record<string, unknown>; owner_id: string; created_at: string; updated_at: string }
export interface PmoBoardRead { key: string; kind: 'base' | 'created'; base_board?: string; template_key?: string; scope?: string; definition?: Record<string, unknown>; filter: Record<string, unknown>; filter_applied: boolean; visible: boolean }
export interface PmoDefaults { executive: string; pmo: string; delivery: string; version: number; updated_at: string | null; updated_by: string | null; can_edit: boolean }
export interface PmoCrossFilter { enabled: boolean; boards: string[]; version: number; updated_at: string | null; updated_by: string | null; can_edit: boolean }
export interface PmoPrefs { favourite_dashboard: string | null; pmo_role: 'executive' | 'pmo' | 'delivery'; last_filter: Record<string, unknown>; updated_at: string | null }
export interface CrossFilter { project?: string; program?: string; portfolio?: string; from?: string; to?: string }

/** C1-8 (10285-10286): extra PMO dashboard templates, cross-filtering and a default dashboard per role. */
export const usePmoTemplates = () =>
  useQuery({ queryKey: ['pmoTemplates'], queryFn: () => api.get<PmoTemplates>('/pmo/dashboards/templates') });

export const usePmoTemplatePreview = (key: string) =>
  useQuery({ queryKey: ['pmoTemplatePreview', key], queryFn: () => api.get<{ template: PmoTemplate }>(`/pmo/dashboards/templates/${encodeURIComponent(key)}/preview`), enabled: key.length > 0 });

export const usePmoDashboards = () =>
  useQuery({ queryKey: ['pmoDashboards'], queryFn: () => api.get<{ items: PmoDashboard[] }>('/pmo/dashboards').then((r) => r.items) });

export const useCreatePmoDashboard = () => {
  const qc = useQueryClient();
  return useMutation<PmoDashboard, ApiError, { template_key: string; key: string; name: string; scope?: string }>({
    mutationFn: (body) => api.post('/pmo/dashboards/from-template', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoDashboards'] }),
  });
};

export const usePmoBoardRead = (key: string, filter: CrossFilter) =>
  useQuery({
    queryKey: ['pmoBoardRead', key, filter],
    queryFn: () => {
      const q = new URLSearchParams(Object.entries(filter).filter(([, v]) => v !== undefined && v !== '') as [string, string][]).toString();
      return api.get<PmoBoardRead>(`/pmo/dashboards/${encodeURIComponent(key)}${q ? `?${q}` : ''}`);
    },
    enabled: key.length > 0,
  });

export const useMyDashboard = () =>
  useQuery({ queryKey: ['myDashboard'], queryFn: () => api.get<{ board_key: string; source: string; role?: string }>('/pmo/dashboards/mine') });

export const usePmoDefaults = () =>
  useQuery({ queryKey: ['pmoDefaults'], queryFn: () => api.get<PmoDefaults>('/pmo/dashboards/defaults') });

export const usePmoCrossFilter = () =>
  useQuery({ queryKey: ['pmoCrossFilter'], queryFn: () => api.get<PmoCrossFilter>('/pmo/dashboards/cross-filter') });

export const usePmoPrefs = () =>
  useQuery({ queryKey: ['pmoPrefs'], queryFn: () => api.get<PmoPrefs>('/pmo/dashboards/prefs') });

export const useSavePmoPrefs = () => {
  const qc = useQueryClient();
  return useMutation<PmoPrefs, ApiError, { favourite_dashboard?: string; pmo_role?: 'executive' | 'pmo' | 'delivery'; last_filter?: CrossFilter }>({
    mutationFn: (body) => api.put('/pmo/dashboards/prefs', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['pmoPrefs'] }); void qc.invalidateQueries({ queryKey: ['myDashboard'] }); },
  });
};

/** One hub tab's live readings (12413): every number comes from the system tables/registers at read time. */
export interface PmoHubDashboard {
  generated_at: string;
  finance: Record<string, unknown>;
  cars: Record<string, unknown>;
  requests: Record<string, unknown>;
}
export const usePmoHubDashboard = () =>
  useQuery({ queryKey: ['pmoHubDashboard'], queryFn: () => api.get<PmoHubDashboard>('/pmo/dashboards/hubs'), refetchInterval: 30_000 });
