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
export interface InitiationDeficiency {
  section: string; field: string; message_en: string; message_ar: string;
  owner_role: string; link: string;
  [key: string]: unknown;
}
export interface SteeringMember {
  user_id: string; interest: string; voting: boolean; veto?: boolean;
  deputy_user_id?: string | null; conflict_declared?: boolean;
  [key: string]: unknown;
}
export interface SteeringMeeting {
  id: string; title: string; status: string; scheduled_at: string;
  agenda?: string[]; minutes?: string | null;
  attendance?: Array<{ seat_user_id: string; user_id: string; present: boolean;
    conflict_declared?: boolean }>;
  [key: string]: unknown;
}
export interface InitiationPackage {
  id: string; project_id: string | null; code: string; status: string;
  payload: Record<string, unknown>; deficiencies: InitiationDeficiency[];
  fingerprint: string | null; version: number;
  assignments: Array<Record<string, unknown>>;
  steering_committee: { members?: SteeringMember[]; [key: string]: unknown } | null;
  decisions: Array<Record<string, unknown>>; ai_drafts: Array<Record<string, unknown>>;
  meetings?: SteeringMeeting[]; votes?: Array<Record<string, unknown>>;
  exception_escalations?: Array<Record<string, unknown>>;
  policy?: Record<string, unknown>; link_options?: Record<string, unknown>;
  validation?: Record<string, unknown>;
}
interface InitiationDashboard {
  packages?: InitiationPackage[];
  roles?: Array<{ code: string; label_en: string; label_ar: string }>;
  steering_formed?: number; decisions_due?: number;
  settings?: Record<string, unknown> & { pmoMode?: string };
}
export function useInitiationDashboard() {
  return useQuery({ queryKey: ['plc22', 'initiation', 'dashboard'],
    queryFn: () => api.get<InitiationDashboard>('/pmo/plc-creation/initiation/dashboard') });
}
export function useInitiationUsers(q = '') {
  return useQuery({ queryKey: ['plc22', 'initiation', 'users', q],
    queryFn: () => api.get<{ items: InitiationUser[] }>('/pmo/plc-creation/initiation/users', { query: { q } }) });
}
function useInitiationMutation<TBody extends Record<string, unknown>>(path: (body: TBody) => string) {
  const qc = useQueryClient();
  return useMutation<InitiationPackage, ApiError, TBody>({
    mutationFn: (body) => {
      const rest: Record<string, unknown> = { ...body };
      delete rest.id; delete rest.draftId;
      return api.post(path(body), { body: rest });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['plc22', 'initiation'] }),
  });
}
export const useInitiationSave = () => useInitiationMutation<Record<string, unknown> & { id?: string; draftId?: string }>(() => '/pmo/plc-creation/initiation/packages');
export const useInitiationSubmit = () => useInitiationMutation<{ id: string }>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/submit`);
export const useInitiationDecide = () => useInitiationMutation<Record<string, unknown> & { id?: string; draftId?: string }>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/decide`);
export const useInitiationActivate = () => useInitiationMutation<Record<string, unknown> & { id?: string; draftId?: string }>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/activate`);
export const useInitiationExceptionEscalate = () => useInitiationMutation<Record<string, unknown> & { id?: string; draftId?: string }>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/exception-escalate`);
export const useInitiationSteeringDecide = () => useInitiationMutation<Record<string, unknown> & { id?: string; draftId?: string }>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/steering-decide`);
export const useSteeringVote = () => useInitiationMutation<Record<string, unknown> & { id?: string; draftId?: string }>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/steering-vote`);
export const useSteeringMeetingSave = () => useInitiationMutation<Record<string, unknown> & { id?: string; draftId?: string }>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/steering-meetings`);
export const useInitiationAiDraftSave = () => useInitiationMutation<Record<string, unknown> & { id?: string; draftId?: string }>(
  (b) => `/pmo/plc-creation/initiation/packages/${b.id}/ai-drafts`);
export const useInitiationAiDraftApply = () => useInitiationMutation<Record<string, unknown> & { id?: string; draftId?: string }>(
  (b) => `/pmo/plc-creation/initiation/ai-drafts/${b.draftId}/apply`);
