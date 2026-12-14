import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export interface Perf57Field { name: string; label_en: string; label_ar: string; type: string; options?: string[] }
export interface Perf57Op { op: string; item: string; write: boolean; fields: Perf57Field[] }
export interface Perf57Record {
  id: string; item_code: string; kind: string; owner_id: string; status: string; title: string;
  payload: Record<string, unknown>; links: Array<Record<string, unknown>>; version: number;
  due_at: string | null; created_at: string; updated_at: string;
}
export interface Perf57SurfaceData {
  group: string; route: string; settingsKey: string;
  items: Array<{ item: string; module: string; grants: string[] }>;
  scope: { user_id: string; roles: string[]; regions: number[] | null; is_admin: boolean };
  grants: string[]; settings: Record<string, unknown>; settingsLayers: unknown[];
  settingsScopes: string[]; operations: Perf57Op[]; outOfScope: string[];
}

export function perf57Client(group = 'measure') {
  const base = '/pmo/settings/perf57';
  const key = ['perf57', group];
  return {
    useSurface: () => useQuery({ queryKey: [...key, 'surface'], queryFn: () => api.get<Perf57SurfaceData>(`${base}/surface`) }),
    useRecords: (item: string) => useQuery({
      queryKey: [...key, 'records', item],
      queryFn: () => api.get<{ items: Perf57Record[] }>(`${base}/records?item=${encodeURIComponent(item)}`),
      enabled: Boolean(item),
    }),
    useRun: () => {
      const qc = useQueryClient();
      return useMutation<{ op: string; result: unknown }, ApiError, { op: string; body: Record<string, unknown> }>({
        mutationFn: (body) => api.post(`${base}/run`, { body }),
        onSuccess: () => qc.invalidateQueries({ queryKey: key }),
      });
    },
    useSaveSettings: () => {
      const qc = useQueryClient();
      return useMutation<unknown, ApiError, { scope: string; scopeId: string; value: Record<string, unknown>; reason: string }>({
        mutationFn: (body) => api.put(`${base}/settings`, { body }),
        onSuccess: () => qc.invalidateQueries({ queryKey: key }),
      });
    },
    useRollbackSettings: () => {
      const qc = useQueryClient();
      return useMutation<unknown, ApiError, { scope: string; scopeId: string; toVersion: number; reason: string }>({
        mutationFn: (body) => api.post(`${base}/settings/rollback`, { body }),
        onSuccess: () => qc.invalidateQueries({ queryKey: key }),
      });
    },
    useCreateRecord: () => {
      const qc = useQueryClient();
      return useMutation<Perf57Record, ApiError, Record<string, unknown>>({
        mutationFn: (body) => api.post(`${base}/records`, { body }),
        onSuccess: () => qc.invalidateQueries({ queryKey: key }),
      });
    },
    useTransition: () => {
      const qc = useQueryClient();
      return useMutation<Perf57Record, ApiError, { id: string; to: string; reason: string; patch: Record<string, unknown> }>({
        mutationFn: ({ id, ...body }) => api.post(`${base}/records/${id}/transition`, { body }),
        onSuccess: () => qc.invalidateQueries({ queryKey: key }),
      });
    },
  };
}
export type Perf57Client = ReturnType<typeof perf57Client>;
