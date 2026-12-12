import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** N-140 "Ask" stage A (migration 3210, contract 0.15.3210): the deterministic query assistant, off by default behind `ask.features`. */
type S = components['schemas'];
export type AskFeatures = S['AskFeatures'];
export type AskFeaturesState = S['AskFeaturesState'];
export type AskSaveInput = S['AskSaveInput'];
export type AskAnswer = S['AskAnswer'];
export type AskGenerated = S['AskGenerated'];

/** The public flags, for every signed-in user (`GET /ask/features`). Fails closed: an error reads as off. */
export const useAskFeatures = () =>
  useQuery({
    queryKey: ['askFeatures'],
    staleTime: 60_000,
    queryFn: () => api.get<AskFeatures>('/ask/features'),
  });

/** The full state with the version, for Settings > Ask (`GET /settings/ask-features`). */
export const useAskSettings = () =>
  useQuery({
    queryKey: ['askSettings'],
    queryFn: () => api.get<AskFeaturesState>('/settings/ask-features'),
  });

export function useSetAskSettings() {
  const qc = useQueryClient();
  return useMutation<AskFeaturesState, ApiError, { version: number; body: AskSaveInput }>({
    mutationFn: ({ version, body }) => api.put('/settings/ask-features', { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['askSettings'] });
      void qc.invalidateQueries({ queryKey: ['askFeatures'] });
    },
  });
}

/** Ask a question (`POST /ask`). */
export function useAsk() {
  return useMutation<AskAnswer, ApiError, { question: string; confirmed?: AskGenerated; records?: { kind: string; id: string }[] }>({
    mutationFn: (body) => api.post('/ask', { body }),
  });
}
