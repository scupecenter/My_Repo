import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { AskMessage, AskQuestionResult, AskShareResult, AskThreadSummary, ConnectAsk, ConnectAskState } from './types';

/** 8080 (design docs/spec/connect-ask.md): the Ask assistant surface. The top-bar button and panel, the conversation
 * list, the question composer, the per-conversation delete and the share-to-thread action. Everything reads the guarded
 * switch first; while `enabled` is false no Ask entry shows. */

/** The Ask switch, the caps and the module scope (8080); while off the top bar shows no Ask button. */
export const useAskFeatures = (enabled = true) => useQuery({ queryKey: ['connect-ask-features'], enabled, queryFn: () => api.get<ConnectAsk>('/connect/ask/features'), staleTime: 30_000 });

/** Settings > Connect > Ask (8080). */
export const useConnectAskSettings = (enabled = true) => useQuery({ queryKey: ['connect-ask-settings'], enabled, queryFn: () => api.get<ConnectAskState>('/settings/connect-ask'), staleTime: 30_000 });

export function useSetConnectAskSettings() {
  const qc = useQueryClient();
  return useMutation<ConnectAskState, ApiError, { version: number; reason: string; value: ConnectAsk }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/connect-ask', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['connect-ask-settings'] }); void qc.invalidateQueries({ queryKey: ['connect-ask-features'] }); },
  });
}

/** My Ask conversations (8080). */
export const useAskThreads = (enabled = true) => useQuery({ queryKey: ['ask-threads'], enabled, queryFn: () => api.get<AskThreadSummary[]>('/connect/ask/threads'), staleTime: 15_000 });

/** The messages of the open conversation (8080); polled gently while the panel waits on the engine. */
export const useAskMessages = (threadId: string | null) =>
  useQuery({
    queryKey: ['ask-messages', threadId],
    enabled: threadId !== null,
    queryFn: () => api.get<AskMessage[]>(`/connect/ask/threads/${threadId}/messages`),
    refetchInterval: (q) => {
      const rows = q.state.data ?? [];
      return rows.length > 0 && rows[rows.length - 1]!.role === 'question' ? 3000 : false;
    },
  });

/** Queue a question; a missing thread_id opens a new conversation (8080). */
export function useAskQuestion() {
  const qc = useQueryClient();
  return useMutation<AskQuestionResult, ApiError, { thread_id?: string | null; question: string }>({
    mutationFn: (b) => api.post('/connect/ask/questions', { body: b }),
    onSettled: (_d, _e, v) => {
      void qc.invalidateQueries({ queryKey: ['ask-threads'] });
      void qc.invalidateQueries({ queryKey: ['ask-messages', v.thread_id ?? null] });
    },
  });
}

/** Delete one of my conversations (8080). */
export function useDropAskThread() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { id: string }>({
    mutationFn: ({ id }) => api.del(`/connect/ask/threads/${id}`),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['ask-threads'] }),
  });
}

/** Share an answer into a Connect thread, citations attached as links (8080). */
export function useShareAskAnswer(threadId: string) {
  return useMutation<AskShareResult, ApiError, { message_id: string; target_thread_id: string }>({
    mutationFn: (b) => api.post(`/connect/ask/threads/${threadId}/share`, { body: b }),
  });
}

/** One Ask extension action (`POST /ask/extensions`); each extension is off by default server-side.
 * PLATREV-20261213-06/07/10/11 surface: multi_step / compare / save_share / research. */
export function useAskExtension() {
  return useMutation<Record<string, unknown>, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.post('/ask/extensions', { body }),
  });
}
