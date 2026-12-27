// Calls in Connect (migration 8064, contract 0.15.8064): voice, video and group calls over LiveKit in a direct thread,
// a channel or a meeting, behind calls.features (off by default). The server mints the room token; the web joins with livekit-client.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { CallEgress, CallState, CallToken, CallsConfig, CallsConfigTest, CallsDeliveryLog, CallsFeatures, CallsFeaturesState } from './types';

export type CallKind = 'direct' | 'channel' | 'meeting';

export const useCallsFeatures = (enabled = true) => useQuery({ queryKey: ['calls-features'], enabled, queryFn: () => api.get<CallsFeatures>('/calls/features'), staleTime: 30_000 });

export const useCall = (id: string | undefined) => useQuery({ queryKey: ['calls', 'one', id], enabled: !!id, queryFn: () => api.get<CallState>(`/calls/${id}`), refetchInterval: 15_000 });

/** The live call of one conversation (for the header button state). */
export const useLiveCall = (kind: CallKind, refId: string | undefined) =>
  useQuery({ queryKey: ['calls', 'live', kind, refId], enabled: !!refId, queryFn: () => api.get<{ id: string | null }>('/calls/live', { query: { kind, ref_id: refId } }) });

export function useStartCall() {
  const qc = useQueryClient();
  return useMutation<CallState, ApiError, { kind: CallKind; ref_id: string }>({
    mutationFn: (b) => api.post<CallState>('/calls', { body: b }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['calls'] }); },
  });
}

export function useEndCall() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string }>({
    mutationFn: ({ id }) => api.post(`/calls/${id}/end`),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['calls'] }); },
  });
}

/** Mint the room token (membership proof and audit happen server-side). */
const CALL_TOKEN_MAX_ATTEMPTS = 3;

/** Transient token-fetch failures retry (network, 408, 429, 5xx); refusals (401/403/404/409) never do. Same policy as the Connect Mobile calls contract. */
function shouldRetryTokenFetch(attempt: number, status: number | null): boolean {
  if (attempt >= CALL_TOKEN_MAX_ATTEMPTS) return false;
  if (status === null) return true;
  return status === 408 || status === 429 || status >= 500;
}

export async function getCallToken(id: string): Promise<CallToken> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await api.post<CallToken>(`/calls/${id}/token`);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : null;
      if (!shouldRetryTokenFetch(attempt, status)) throw e;
      await new Promise((resolve) => setTimeout(resolve, Math.min(400 * 2 ** (attempt - 1), 2000)));
    }
  }
}

export const useCallsSettings = (enabled = true) => useQuery({ queryKey: ['calls-settings'], enabled, queryFn: () => api.get<CallsFeaturesState>('/settings/calls-features'), staleTime: 30_000 });

export function useSetCallsSettings() {
  const qc = useQueryClient();
  return useMutation<CallsFeaturesState, ApiError, { version?: number; reason: string; value: Partial<CallsFeatures> }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/calls-features', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['calls-settings'] }); void qc.invalidateQueries({ queryKey: ['calls-features'] }); },
  });
}

export const useCallsConfig = (enabled = true) => useQuery({ queryKey: ['calls-config'], enabled, queryFn: () => api.get<CallsConfig>('/settings/calls-config'), staleTime: 30_000 });

export function useSetCallsConfig() {
  const qc = useQueryClient();
  return useMutation<CallsConfig, ApiError, { version?: number; reason: string; url?: string; api_key?: string; secret?: string; clear_secret?: boolean; turn_url?: string; turn_secret?: string; clear_turn_secret?: boolean }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/calls-config', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['calls-config'] }); },
  });
}

/** Live test against the call server (999569): draft values when given, else the stored configuration; the proof is fingerprint-bound. */
export function useTestCallsConfig() {
  const qc = useQueryClient();
  return useMutation<CallsConfigTest, ApiError, { reason: string; url?: string; api_key?: string; secret?: string; turn_url?: string; turn_secret?: string }>({
    mutationFn: (b) => api.post('/settings/calls-config/test', { body: b }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['calls-config'] }); },
  });
}

/** Complete delete (999569): config, both sealed secrets and the test proof are wiped and calls turn off. */
export function useClearCallsConfig() {
  const qc = useQueryClient();
  return useMutation<CallsConfig, ApiError, { version?: number; reason: string }>({
    mutationFn: ({ version, reason }) => api.del('/settings/calls-config', { version, body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['calls-config'] }); },
  });
}

/** The call-invitation delivery log (99956): counts by status + newest IDs-only rows. */
export const useCallsDeliveries = (enabled = true) => useQuery({ queryKey: ['calls-deliveries'], enabled, queryFn: () => api.get<CallsDeliveryLog>('/settings/calls-deliveries'), staleTime: 15_000 });

/** Egress recording start/stop (9995691): starter/organizer only, only while recording is on. */
export function useCallEgress() {
  const qc = useQueryClient();
  return useMutation<CallEgress, ApiError, { id: string; action: 'start' | 'stop' }>({
    mutationFn: ({ id, action }) => api.post<CallEgress>(`/calls/${id}/egress`, { body: { action } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['calls'] }); },
  });
}
