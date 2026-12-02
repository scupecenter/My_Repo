import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
// ENG-23 shared approval engine (contract 0.15.3000)
export type ApprovalEngineState = S['ApprovalEngineState'];
export type ApprovalEngineInput = S['ApprovalEngineInput'];
export type ApprovalStageDef = S['ApprovalStageDef'];
export type ApprovalDecisionList = S['ApprovalDecisionList'];
export const useApprovalEngine = () => useQuery({ queryKey: ['approval-engine'], queryFn: () => api.get<ApprovalEngineState>('/approval-engine') });
export const useSetApprovalEngine = () => {
  const qc = useQueryClient();
  return useMutation<ApprovalEngineState, ApiError, { version: number } & ApprovalEngineInput>({
    mutationFn: ({ version, ...body }) => api.put('/approval-engine', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['approval-engine'] }); void qc.invalidateQueries({ queryKey: ['approval-decisions'] }); },
  });
};
/** The record of decisions, newest first, for one area (or all) and one register (or all). */
export const useApprovalDecisions = (area: string, register: string) =>
  useQuery({
    queryKey: ['approval-decisions', area, register],
    queryFn: () => api.get<ApprovalDecisionList>('/approval-engine/decisions', { query: { ...(area ? { area } : {}), ...(register ? { register_key: register } : {}), limit: 50 } }),
  });
