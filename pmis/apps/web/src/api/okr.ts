import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** I-7 (contract 0.15.5004, migrations 4245 and 4228): the goals (OKR) layer, who reads goals, and the record's own page. */
type S = components['schemas'];
export type OkrGoal = S['OkrGoal'];
export type OkrGoalDetail = S['OkrGoalDetail'];
export type OkrGoalInput = S['OkrGoalInput'];
export type OkrKeyResultInput = S['OkrKeyResultInput'];
export type OkrGoalLinkInput = S['OkrGoalLinkInput'];
export type RecordPage = S['RecordPage'];
export type GoalsVisibility = S['GoalsVisibility'];

export const useGoals = () => useQuery({ queryKey: ['okr', 'goals'], queryFn: () => api.get<{ items: OkrGoal[] }>('/okr/goals') });
export const useGoal = (id: string | null) => useQuery({ queryKey: ['okr', 'goal', id], enabled: !!id, queryFn: () => api.get<OkrGoalDetail>(`/okr/goals/${id}`) });

function useGoalMutation<V>(fn: (v: V) => Promise<OkrGoalDetail>) {
  const qc = useQueryClient();
  return useMutation<OkrGoalDetail, ApiError, V>({
    mutationFn: fn,
    onSuccess: (r) => { qc.setQueryData(['okr', 'goal', r.id], r); void qc.invalidateQueries({ queryKey: ['okr', 'goals'] }); },
  });
}
export const useSaveGoal = () => useGoalMutation<{ id: string | null; body: OkrGoalInput }>(({ id, body }) => (id ? api.put(`/okr/goals/${id}`, { body }) : api.post('/okr/goals', { body })));
export const useSaveKeyResult = () => useGoalMutation<{ goal: string; id: string | null; body: OkrKeyResultInput }>(({ goal, id, body }) =>
  (id ? api.put(`/okr/goals/${goal}/key-results/${id}`, { body }) : api.post(`/okr/goals/${goal}/key-results`, { body })));
export const useRefreshKeyResult = () => useGoalMutation<{ goal: string; id: string }>(({ goal, id }) => api.post(`/okr/goals/${goal}/key-results/${id}/refresh`));
export const useLinkGoal = () => useGoalMutation<{ goal: string; body: OkrGoalLinkInput }>(({ goal, body }) => api.post(`/okr/goals/${goal}/links`, { body }));

export const useGoalsVisibility = () => useQuery({ queryKey: ['goalsVisibility'], queryFn: () => api.get<GoalsVisibility>('/settings/goals-visibility') });
export function useSetGoalsVisibility() {
  const qc = useQueryClient();
  return useMutation<GoalsVisibility, ApiError, { version: number; body: { org_wide: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/goals-visibility', { version, body }),
    onSuccess: (r) => { qc.setQueryData(['goalsVisibility'], r); void qc.invalidateQueries({ queryKey: ['okr'] }); },
  });
}

export const useRecordPage = (key: string, entity: string | undefined) =>
  useQuery({ queryKey: ['recordPage', entity], enabled: !!entity, queryFn: () => api.get<RecordPage>(`/registers/${key}/records/${entity}/page`) });
export function useSaveRecordPage(key: string, entity: string) {
  const qc = useQueryClient();
  return useMutation<RecordPage, ApiError, { blocks: Record<string, unknown>[]; reason: string }>({
    mutationFn: (body) => api.put(`/registers/${key}/records/${entity}/page`, { body }),
    onSuccess: (r) => qc.setQueryData(['recordPage', entity], r),
  });
}
