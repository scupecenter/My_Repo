import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** CON-11: SIEM export + GitHub repository screens (were API-only). */
export interface SiemConfig {
  enabled: boolean;
  preset?: string;
  transport: string;
  format: string;
  endpoint: string;
  header_name?: string;
  ca_pem?: string;
  streams: string[];
  min_severity: string;
  lag_alert_seconds: number;
  has_token?: boolean;
}
export interface SiemCursorRow {
  stream: string;
  last_id: number;
  last_sent_at: string | null;
  failures: number;
  last_error: string | null;
  lag_seconds?: number | null;
}
export interface SiemState { config: SiemConfig; cursor: { items?: SiemCursorRow[] } }
export interface GithubRepo {
  id: string;
  full_name: string;
  active: boolean;
  region_id: number | null;
  links: number;
  last_delivery: {
    delivery_id: string; event: string; action: string | null;
    pr_number: number | null; received_at: string; processed: boolean; note: string | null;
  } | null;
}

export const useSiemState = () =>
  useQuery({ queryKey: ['settings', 'siem-export'], retry: false, queryFn: () => api.get<SiemState>('/settings/siem-export') });

export function useSaveSiem() {
  const qc = useQueryClient();
  return useMutation<SiemState, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.put('/settings/siem-export', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['settings', 'siem-export'] }),
  });
}

export function useSiemTest() {
  const qc = useQueryClient();
  return useMutation<{ sent: boolean }, ApiError, void>({
    mutationFn: () => api.post('/settings/siem-export/test'),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['settings', 'siem-export'] }),
  });
}

export function useSiemReplay() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { stream: string; from_id: number; reason: string }>({
    mutationFn: (body) => api.post('/settings/siem-export/replay', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['settings', 'siem-export'] }),
  });
}

export const useGithubRepos = () =>
  useQuery({
    queryKey: ['settings', 'github-repos'], retry: false,
    queryFn: () => api.get<{ items: GithubRepo[]; webhook_url: string }>('/settings/integrations/github/repos'),
  });

export function useSaveGithubRepo() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { full_name: string; webhook_secret: string; active: boolean; reason: string }>({
    mutationFn: (body) => api.post('/settings/integrations/github/repos', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['settings', 'github-repos'] }),
  });
}

export function useDeleteGithubRepo() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.del(`/settings/integrations/github/repos/${id}`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['settings', 'github-repos'] }),
  });
}
