import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** PMO-03 (migration 9795): stage gates, decision rights and the maturity ladder. */
export type StageGateSettings = components['schemas']['StageGateSettings'];
export type StageGateDefinition = components['schemas']['StageGateDefinition'];
export type StageGateMaturityLevel = components['schemas']['StageGateMaturityLevel'];
export type StageGateDecision = components['schemas']['StageGateDecision'];
export type StageGateDecisionInput = components['schemas']['StageGateDecisionInput'];
export type StageGateDecisionRights = components['schemas']['StageGateDecisionRights'];
export type StageGateState = components['schemas']['StageGateState'];
export type StageGateMaturity = components['schemas']['StageGateMaturity'];

export const useStageGateSettings = () => useQuery({
  queryKey: ['stage-gate-settings'], retry: false,
  queryFn: () => api.get<StageGateSettings>('/pmo/stage-gates/settings'),
});

export function useSetStageGateMaturity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { target_level: number; reason: string; version: number }) =>
      api.put<StageGateSettings>('/pmo/stage-gates/settings/maturity', {
        body: { target_level: input.target_level, reason: input.reason }, version: input.version,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['stage-gate-settings'] }),
  });
}

export const useStageGateState = (subjectKind: 'project' | 'site', subjectId: string, enabled = true) => useQuery({
  queryKey: ['stage-gate-state', subjectKind, subjectId], retry: false, enabled,
  queryFn: () => api.get<StageGateState>(`/pmo/stage-gates/state?subject_kind=${subjectKind}&subject_id=${subjectId}`),
});

export function useDecideStageGate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: StageGateDecisionInput) =>
      api.post<{ decision: StageGateDecision; state: StageGateState }>('/pmo/stage-gates/decisions', { body: input }),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ['stage-gate-state', v.subject_kind, v.subject_id] });
      qc.invalidateQueries({ queryKey: ['stage-gate-decisions', v.subject_kind, v.subject_id] });
    },
  });
}

export const useStageGateDecisions = (subjectKind: 'project' | 'site', subjectId: string, enabled = true) => useQuery({
  queryKey: ['stage-gate-decisions', subjectKind, subjectId], retry: false, enabled,
  queryFn: () => api.get<StageGateDecision[]>(`/pmo/stage-gates/decisions?subject_kind=${subjectKind}&subject_id=${subjectId}`),
});

export const useStageGateDecisionRights = (gateKey: string, subjectKind: 'project' | 'site', subjectId: string, goalId?: string, enabled = true, amount?: number, currency?: string) => useQuery({
  queryKey: ['stage-gate-decision-rights', gateKey, subjectKind, subjectId, goalId ?? null, amount ?? null, currency ?? null], retry: false, enabled,
  queryFn: () => api.get<StageGateDecisionRights>(
    `/pmo/stage-gates/decision-rights?gate_key=${gateKey}&subject_kind=${subjectKind}&subject_id=${subjectId}${goalId ? `&goal_id=${goalId}` : ''}${amount !== undefined ? `&amount=${amount}` : ''}${currency ? `&currency=${currency}` : ''}`),
});

export const useStageGateMaturity = (subjectKind: 'project' | 'site', subjectId: string) => useQuery({
  queryKey: ['stage-gate-maturity', subjectKind, subjectId], retry: false,
  queryFn: () => api.get<StageGateMaturity>(`/pmo/stage-gates/maturity?subject_kind=${subjectKind}&subject_id=${subjectId}`),
});

export function useAssessStageGateMaturity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: components['schemas']['StageGateMaturityAssessmentInput']) =>
      api.post<StageGateMaturity>('/pmo/stage-gates/maturity/assessments', { body: input }),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ['stage-gate-maturity', v.subject_kind, v.subject_id] });
      qc.invalidateQueries({ queryKey: ['stage-gate-state', v.subject_kind, v.subject_id] });
    },
  });
}
