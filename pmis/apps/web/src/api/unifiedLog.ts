import { useMutation, useQuery } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** SEC27-07: the unified security+audit log over the same sources (read-only, sealed export). */
export type UnifiedLogItem = {
  id: number; source: 'audit' | 'security'; at: string; event: string; outcome: string; severity: string;
  actor?: { id: string; display_name: string } | null;
  user?: { id: string; display_name: string } | null;
  site_code?: string | null; reason?: string | null;
  detail?: unknown; details?: unknown; before?: unknown; after?: unknown;
  links: Record<string, string>;
};
export type UnifiedLogPage = {
  items: UnifiedLogItem[];
  timeline: { at: string; id: string; event: string; severity: string; outcome: string }[];
  page: { limit: number; next_cursor: string | null; sources: { audit: number; security: number } };
  settings: { alert_min_severity: string; alerts_enabled: boolean; export_requires_step_up: boolean; retention_screen: string; read_only: boolean };
};
export const useUnifiedLog = (query: Record<string, string>) => useQuery({
  queryKey: ['unified-log', query],
  queryFn: () => api.get<UnifiedLogPage>('/audit-log', { query: { view: 'unified', ...query, limit: 50 } }),
});
export const useUnifiedExport = () => useMutation<{ filename: string; body: string; seal: string; rows: number }, ApiError, Record<string, string>>({
  mutationFn: (filters) => api.post('/audit-log/exports', { body: { unified_export: filters } }),
});
export const useUnifiedVerify = () => useMutation<{ valid: boolean }, ApiError, { body: string; seal: string }>({
  mutationFn: (input) => api.post('/audit-log/exports', { body: { unified_verify: input } }),
});
