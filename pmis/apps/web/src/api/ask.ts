import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** N-140 "Ask" stage A (migration 3210, contract 0.15.3210): the deterministic query assistant, off by default behind `ask.features`. */
type S = components['schemas'];
export type AskFeatures = S['AskFeatures'];
export type AskFeaturesState = S['AskFeaturesState'];
export type AskSaveInput = S['AskSaveInput'];
export type AskAnswer = S['AskAnswer'];
export interface AskExtensions {
  multi_step: { enabled: boolean; max_steps: number };
  compare: { enabled: boolean; max_items: number };
  report_from_chat: { enabled: boolean; formats: ('markdown' | 'text')[] };
  convert: { enabled: boolean; targets: ('task' | 'issue' | 'decision')[] };
  glossary: { enabled: boolean; custom_terms: { term: string; ar: string; en: string }[] };
  save_share: { enabled: boolean; allow_share: boolean; retention_days: number };
  research: { enabled: boolean; max_subquestions: number; require_sources: boolean };
}
export const ASK_EXTENSIONS_DEFAULTS: AskExtensions = {
  multi_step: { enabled: false, max_steps: 5 },
  compare: { enabled: false, max_items: 4 },
  report_from_chat: { enabled: false, formats: ['markdown'] },
  convert: { enabled: false, targets: ['task', 'issue', 'decision'] },
  glossary: { enabled: false, custom_terms: [] },
  save_share: { enabled: false, allow_share: false, retention_days: 90 },
  research: { enabled: false, max_subquestions: 5, require_sources: true },
};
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

/** One Ask extension action (`POST /ask/extensions`); each extension is off by default server-side. */
export function useAskExtension() {
  return useMutation<Record<string, unknown>, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.post('/ask/extensions', { body }),
  });
}
