import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import { persistedSurfaceClient, type PersistedSurfaceClient } from './persistedSurface';

export function plc22Client(group: string) {
  return persistedSurfaceClient('/pmo/plc-creation', ['plc22', group]);
}
export type Plc22Client = PersistedSurfaceClient;

export interface InitiationUser { id: string; display_name: string; employee_id: string | null; system_roles: string[] }
interface InitiationDeficiency {
  section: string; field: string; message_en: string; message_ar: string;
  owner_role: string; link: string;
  [key: string]: unknown;
}
interface SteeringMember {
  user_id: string; interest: string; voting: boolean; veto?: boolean;
  deputy_user_id?: string | null; conflict_declared?: boolean;
  [key: string]: unknown;
}
interface SteeringMeeting {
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
