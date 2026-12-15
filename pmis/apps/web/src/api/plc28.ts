import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export interface Plc28Field { name: string; label_en: string; label_ar: string; type: string; options?: string[] }
export interface Plc28Op { op: string; item: string; write: boolean; fields: Plc28Field[] }
export interface Plc28Record {
  id: string; item_code: string; kind: string; owner_id: string; status: string; title: string;
  payload: Record<string, unknown>; links: Array<Record<string, unknown>>; version: number;
  due_at: string | null; created_at: string; updated_at: string;
}
export interface Plc28SurfaceData {
  group: string; route: string; settingsKey: string;
  items: Array<{ item: string; module: string; grants: string[] }>;
  scope: { user_id: string; roles: string[]; regions: number[] | null; is_admin: boolean };
  grants: string[]; settings: Record<string, unknown>; settingsLayers: unknown[];
  settingsScopes: string[]; operations: Plc28Op[]; outOfScope: string[];
}

export function plc28Client(group: string) {
  const base = '/pmo/plc-foundation';
  const key = ['plc28', group];
  return {
    useSurface: () => useQuery({ queryKey: [...key, 'surface'], queryFn: () => api.get<Plc28SurfaceData>(`${base}/surface`) }),
    useRecords: (item: string) => useQuery({
      queryKey: [...key, 'records', item],
      queryFn: () => api.get<{ items: Plc28Record[] }>(`${base}/records?item=${encodeURIComponent(item)}`),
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
      return useMutation<Plc28Record, ApiError, Record<string, unknown>>({
        mutationFn: (body) => api.post(`${base}/records`, { body }),
        onSuccess: () => qc.invalidateQueries({ queryKey: key }),
      });
    },
    useTransition: () => {
      const qc = useQueryClient();
      return useMutation<Plc28Record, ApiError, { id: string; to: string; reason: string; patch: Record<string, unknown> }>({
        mutationFn: ({ id, ...body }) => api.post(`${base}/records/${id}/transition`, { body }),
        onSuccess: () => qc.invalidateQueries({ queryKey: key }),
      });
    },
  };
}
export type Plc28Client = ReturnType<typeof plc28Client>;
