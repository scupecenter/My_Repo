import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export interface Plc22Field { name: string; label_en: string; label_ar: string; type: string; options?: string[] }
export interface Plc22Op { op: string; item: string; write: boolean; fields: Plc22Field[] }
export interface Plc22Record {
  id: string; item_code: string; kind: string; owner_id: string; status: string; title: string;
  payload: Record<string, unknown>; links: Array<Record<string, unknown>>; version: number;
  due_at: string | null; created_at: string; updated_at: string;
}
export interface Plc22SurfaceData {
  group: string; route: string; settingsKey: string;
  items: Array<{ item: string; module: string; grants: string[] }>;
  scope: { user_id: string; roles: string[]; regions: number[] | null; is_admin: boolean };
  grants: string[]; settings: Record<string, unknown>; settingsLayers: unknown[];
  settingsScopes: string[]; operations: Plc22Op[]; outOfScope: string[];
}

export function plc22Client(group: string) {
  const base = '/pmo/plc-creation';
  const key = ['plc22', group];
  return {
    useSurface: () => useQuery({ queryKey: [...key, 'surface'], queryFn: () => api.get<Plc22SurfaceData>(`${base}/surface`) }),
    useRecords: (item: string) => useQuery({
      queryKey: [...key, 'records', item],
      queryFn: () => api.get<{ items: Plc22Record[] }>(`${base}/records?item=${encodeURIComponent(item)}`),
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
      return useMutation<Plc22Record, ApiError, Record<string, unknown>>({
        mutationFn: (body) => api.post(`${base}/records`, { body }),
        onSuccess: () => qc.invalidateQueries({ queryKey: key }),
      });
    },
    useTransition: () => {
      const qc = useQueryClient();
      return useMutation<Plc22Record, ApiError, { id: string; to: string; reason: string; patch: Record<string, unknown> }>({
        mutationFn: ({ id, ...body }) => api.post(`${base}/records/${id}/transition`, { body }),
        onSuccess: () => qc.invalidateQueries({ queryKey: key }),
      });
    },
  };
}
export type Plc22Client = ReturnType<typeof plc22Client>;

export interface InitiationUser { id: string; display_name: string; employee_id: string | null; system_roles: string[] }
export interface InitiationPackage {
  id: string; project_id: string | null; code: string; status: string;
  payload: Record<string, any>; deficiencies: Array<Record<string, any>>;
  fingerprint: string | null; version: number;
  assignments: Array<Record<string, any>>;
  steering_committee: Record<string, any> | null;
  decisions: Array<Record<string, any>>; ai_drafts: Array<Record<string, any>>;
  meetings?: Array<Record<string, any>>; votes?: Array<Record<string, any>>;
  exception_escalations?: Array<Record<string, any>>;
  policy?: Record<string, any>; link_options?: Record<string, any>;
  validation?: Record<string, any>;
}
export function useInitiationDashboard() {
  return useQuery({ queryKey: ['plc22', 'initiation', 'dashboard'],
    queryFn: () => api.get<any>('/pmo/plc-creation/initiation/dashboard') });
}
export function useInitiationUsers(q = '') {
  return useQuery({ queryKey: ['plc22', 'initiation', 'users', q],
    queryFn: () => api.get<{ items: InitiationUser[] }>('/pmo/plc-creation/initiation/users', { query: { q } }) });
}
function initiationMutation<TBody>(path: (body: TBody) => string) {
  const qc = useQueryClient();
  return useMutation<any, ApiError, TBody>({
    mutationFn: (body) => {
      const { id: _id, draftId: _draftId, ...rest } = body as Record<string, unknown>;
      return api.post(path(body), { body: rest });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['plc22', 'initiation'] }),
  });
}
export const useInitiationSave = () => initiationMutation<any>(() => '/pmo/plc-creation/initiation/packages');
export const useInitiationSubmit = () => initiationMutation<{ id: string }>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/submit`);
export const useInitiationDecide = () => initiationMutation<any>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/decide`);
export const useInitiationActivate = () => initiationMutation<any>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/activate`);
export const useInitiationExceptionEscalate = () => initiationMutation<any>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/exception-escalate`);
export const useInitiationSteeringDecide = () => initiationMutation<any>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/steering-decide`);
export const useSteeringVote = () => initiationMutation<any>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/steering-vote`);
export const useSteeringMeetingSave = () => initiationMutation<any>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/steering-meetings`);
export const useInitiationAiDraftSave = () => initiationMutation<any>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/ai-drafts`);
export const useInitiationAiDraftApply = () => initiationMutation<any>(
  (b) => `/pmo/plc-creation/initiation/ai-drafts/${b.draftId}/apply`);
