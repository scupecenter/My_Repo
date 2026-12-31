import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, API_BASE, type ApiError } from './client';

/** Contract 0.15.2520: voice notes on a site, a task or a snag. The database decides every rule (switch, right, size, length). */
export type VoiceTarget = 'site' | 'task' | 'snag';
export interface VoiceNote { id: string; target_type: VoiceTarget; target_id: string; mime_type: string; size_bytes: number; duration_ms: number; transcript: string | null; created_by?: string; author_name?: string | null; created_at: string; mine: boolean; purged?: boolean }
export interface VoiceNotes { enabled: boolean; transcript: boolean; max_seconds: number; can_add: boolean; items: VoiceNote[]; dictation_enabled?: boolean; commands_enabled?: boolean; tts_enabled?: boolean; language?: string; dialect?: string; tts_rate?: number; provider?: string; raw_retention_days?: number; emergency_stop?: boolean }
export interface VoiceProviderDashboard { cfg: { enabled: boolean; external_send_enabled: boolean }; provider: { provider: string; provider_url: string; provider_model: string; provider_key_set: boolean; provider_language: string; data_residency: string }; runs: { id: string; action: string; provider: string; model: string; state: string; created_at: string }[]; kpi: { tests_ok: number; transcribed: number; failed: number } }
export interface VoiceConfig { version: number; provider_url?: string; provider_model?: string; provider_key_ref?: string; provider_language?: string; data_residency?: 'in_country_only' | 'external_allowed'; enabled: boolean; max_seconds: number; max_mb: number; retention_days: number | null; transcript: boolean; dictation_enabled: boolean; commands_enabled: boolean; tts_enabled: boolean; language: 'auto' | 'ar' | 'en'; dialect: string; tts_rate: number; provider: 'browser' | 'local' | 'external'; raw_retention_days: number; emergency_stop: boolean }
type VoiceConfigInput = Partial<Omit<VoiceConfig, 'version'>>;

export const voiceAudioUrl = (id: string): string => `${API_BASE}/voice-notes/${id}/audio`;
export const useVoiceNotes = (type: VoiceTarget, id: string) => useQuery({ queryKey: ['voice', type, id], queryFn: () => api.get<VoiceNotes>('/voice-notes', { query: { target_type: type, target_id: id } }) });
export const useVoiceConfig = () => useQuery({ queryKey: ['voice', 'config'], queryFn: () => api.get<VoiceConfig>('/voice-notes/config') });

const useInvalidate = () => { const qc = useQueryClient(); return () => { void qc.invalidateQueries({ queryKey: ['voice'] }); }; };
export const useAddVoiceNote = () => {
  const inv = useInvalidate();
  return useMutation<VoiceNote, ApiError, { type: VoiceTarget; id: string; blob: Blob; duration_ms: number; key: string }>({
    mutationFn: ({ type, id, blob, duration_ms, key }) => {
      const fd = new FormData();
      fd.append('target_type', type); fd.append('target_id', id); fd.append('duration_ms', String(Math.round(duration_ms)));
      fd.append('file', blob, 'note');
      return api.post('/voice-notes', { idempotencyKey: key, body: fd });
    },
    onSettled: inv,
  });
};
export const useSetTranscript = () => { const inv = useInvalidate(); return useMutation<VoiceNote, ApiError, { id: string; text: string | null }>({ mutationFn: ({ id, text }) => api.put(`/voice-notes/${id}/transcript`, { body: { text } }), onSettled: inv }); };
export const useWithdrawVoiceNote = () => { const inv = useInvalidate(); return useMutation<unknown, ApiError, { id: string; reason: string }>({ mutationFn: ({ id, reason }) => api.post(`/voice-notes/${id}/withdraw`, { body: { reason } }), onSettled: inv }); };
export const useSaveVoiceConfig = () => {
  const inv = useInvalidate();
  return useMutation<VoiceConfig, ApiError, { version: number; body: VoiceConfigInput & { reason: string } }>({ mutationFn: ({ version, body }) => api.put('/voice-notes/config', { version, body }), onSettled: inv });
};
export const useVoiceProviderDashboard = () => useQuery({ queryKey: ['voice', 'provider'], queryFn: () => api.get<VoiceProviderDashboard>('/voice-notes/provider') });
export const useTestVoiceProvider = () => {
  const inv = useInvalidate();
  return useMutation<{ ok: boolean; provider: string; model: string }, ApiError, { reason: string }>({ mutationFn: (body) => api.post('/voice-notes/config/test', { body }), onSettled: inv });
};
export const useTranscribeVoiceNote = () => {
  const inv = useInvalidate();
  return useMutation<VoiceNote, ApiError, { id: string; reason: string }>({ mutationFn: ({ id, reason }) => api.post(`/voice-notes/${id}/transcribe`, { body: { reason } }), onSettled: inv });
};
export const usePurgeVoiceNotes = () => { const inv = useInvalidate(); return useMutation<{ purged: number; removed: number }, ApiError, { reason: string }>({ mutationFn: (body) => api.post('/admin/voice-notes/purge', { body }), onSettled: inv }); };
