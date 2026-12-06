import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** M6 (migration 2210): click-to-call and the call log. Types come from contracts/openapi.yaml (npm run gen:api). */
export type VoipModuleState = components['schemas']['VoipModule'];
export type CdrState = components['schemas']['CdrSettings'];
export type CallLog = components['schemas']['CallLog'];
export type CallLogInput = components['schemas']['CallLogInput'];

export const useVoipModule = () => useQuery({ queryKey: ['voip', 'module'], queryFn: () => api.get<VoipModuleState>('/voip/module'), retry: false });
export const useSetVoipModule = () => {
  const qc = useQueryClient();
  return useMutation<VoipModuleState, ApiError, { enabled: boolean; reason: string; version: number }>({
    mutationFn: ({ enabled, reason, version }) => api.put('/voip/module', { body: { enabled, reason }, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['voip'] }),
  });
};
export const useCdrSettings = () => useQuery({ queryKey: ['voip', 'cdr'], queryFn: () => api.get<CdrState>('/voip/cdr'), retry: false });
export const useSetCdr = () => {
  const qc = useQueryClient();
  return useMutation<CdrState, ApiError, { enabled: boolean; reason: string; version: number }>({
    mutationFn: ({ enabled, reason, version }) => api.put('/voip/cdr', { body: { enabled, reason }, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['voip'] }),
  });
};
export const useRegenCdrToken = () => {
  const qc = useQueryClient();
  return useMutation<CdrState & { token: string }, ApiError, { reason: string }>({
    mutationFn: (b) => api.post('/voip/cdr/token', { body: b }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['voip'] }),
  });
};
export const useCallLogs = (filters: { site_id?: string; register_key?: string; record_id?: string } = {}) =>
  useQuery({ queryKey: ['voip', 'calls', filters], queryFn: () => api.get<CallLog[]>('/voip/calls', { query: filters }), retry: false });
export const useAddCall = () => {
  const qc = useQueryClient();
  return useMutation<CallLog, ApiError, CallLogInput>({
    mutationFn: (b) => api.post('/voip/calls', { body: b }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['voip'] }),
  });
};
/** Click-to-call: a phone number dials over tel:, a SIP address (user@pbx or sip:...) over sip:. */
export const callHref = (number: string): string =>
  number.startsWith('sip:') ? number : number.includes('@') ? `sip:${number}` : `tel:${number.replace(/[^+0-9*#]/g, '')}`;
