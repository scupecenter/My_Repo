import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Activation settings: signed-license vendor key, added languages, meeting voice. */
export type LicenseKeySettings = { enabled: boolean; has_key: boolean; fingerprint: string | null; version: number };
export const useLicenseKey = () =>
  useQuery({ queryKey: ['activation-license-key'], retry: false, queryFn: () => api.get<LicenseKeySettings>('/settings/license-key') });
export const useSaveLicenseKey = () => {
  const qc = useQueryClient();
  return useMutation<LicenseKeySettings, ApiError, { enabled: boolean; public_key_pem: string; clear_key?: boolean; confirm_replace?: boolean; reason: string; version: number }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/license-key', { body, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['activation-license-key'] }),
  });
};
export const useTestLicenseKey = () => useMutation<{ ok: boolean; detail: string; fingerprint?: string }, ApiError, { public_key_pem: string }>({
  mutationFn: (body) => api.post('/settings/license-key/test', { body }),
});

export type LanguageCompleteness = {
  complete: boolean; total: number; valid: number; percent: number;
  missing_count: number; extra_count: number; error_count: number;
  missing: string[]; extra: string[]; errors: string[];
  reference_fingerprint: string; stale?: boolean; checked_at?: string | null;
};
export type LanguagePackInfo = { code: string; name: string; dir: 'ltr' | 'rtl'; enabled: boolean; keys: number;
  completeness: LanguageCompleteness };
export const useLanguages = () =>
  useQuery({ queryKey: ['activation-languages'], retry: false,
    queryFn: () => api.get<{ items: LanguagePackInfo[]; version: number }>('/settings/languages') });
export const useTestLanguage = () => useMutation<{ ok: boolean; detail: string; keys: number; completeness?: LanguageCompleteness }, ApiError, { pack: unknown }>({
  mutationFn: (body) => api.post('/settings/languages/test', { body }),
});
export const useSaveLanguage = () => {
  const qc = useQueryClient();
  return useMutation<{ code: string; enabled: boolean; version: number; completeness: LanguageCompleteness }, ApiError, { pack: unknown; enabled: boolean; reason: string }>({
    mutationFn: (body) => api.post('/settings/languages', { body }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['activation-languages'] }),
  });
};
export const useSetLanguageEnabled = () => {
  const qc = useQueryClient();
  return useMutation<{ code: string; enabled: boolean; version: number; completeness: LanguageCompleteness }, ApiError, { code: string; enabled: boolean; reason: string }>({
    mutationFn: ({ code, enabled, reason }) => api.put(`/settings/languages/${code}/enabled`, { body: { enabled, reason } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['activation-languages'] }),
  });
};
export const useWipeLanguage = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { code: string; reason: string }>({
    mutationFn: ({ code, reason }) => api.del(`/settings/languages/${code}`, { body: { reason } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['activation-languages'] }),
  });
};

export type VoiceMeetingSettings = {
  enabled: boolean; captions_enabled: boolean; translation_enabled: boolean;
  transcription_enabled: boolean;
  voiceover_enabled: boolean; voiceover_rate: number;
  provider: 'browser' | 'openai' | 'azure' | 'deepgram' | 'google' | 'custom';
  base_url: string; region: string; model: string; translation_model: string;
  source_language: string; target_languages: string[];
  store_transcript: boolean; retention_days: number;
  has_secret: boolean; version: number;
};
type VoiceMeetingSave = Omit<VoiceMeetingSettings, 'has_secret' | 'version'> & {
  secret?: string; clear_secret?: boolean; reason: string; version: number };
export const useVoiceMeetingSettings = () =>
  useQuery({ queryKey: ['activation-voice-meeting'], retry: false,
    queryFn: () => api.get<VoiceMeetingSettings>('/settings/voice-meeting') });
export const useSaveVoiceMeeting = () => {
  const qc = useQueryClient();
  return useMutation<VoiceMeetingSettings, ApiError, VoiceMeetingSave>({
    mutationFn: ({ version, ...body }) => api.put('/settings/voice-meeting', { body, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['activation-voice-meeting'] }),
  });
};
export const useTestVoiceMeeting = () =>
  useMutation<{ ok: boolean; detail: string }, ApiError, Omit<VoiceMeetingSave, 'enabled' | 'reason' | 'version'>>({
    mutationFn: (body) => api.post('/settings/voice-meeting/test', { body }),
  });
export type VoiceMeetingRuntime = Pick<VoiceMeetingSettings,
  'enabled' | 'captions_enabled' | 'translation_enabled' | 'transcription_enabled'
  | 'voiceover_enabled' | 'voiceover_rate' | 'store_transcript'
  | 'provider' | 'source_language' | 'target_languages'>;
export type VoiceTranscriptLine = {
  id: string; body: string; language: string | null;
  translated_body: string | null; target_language: string | null;
  author_id: string; created_at: string };
export const useVoiceTranscripts = (meetingId: string | undefined, enabled: boolean) =>
  useQuery({ queryKey: ['voice-transcript', meetingId], retry: false,
    enabled: enabled && Boolean(meetingId),
    queryFn: () => api.get<{ meeting_id: string; items: VoiceTranscriptLine[] }>(
      `/settings/voice-meeting/transcript?meeting_id=${encodeURIComponent(meetingId ?? '')}`) });
export const useRecordVoiceTranscript = () => {
  const qc = useQueryClient();
  return useMutation<{ id: string; meeting_id: string; created_at: string }, ApiError,
    { meeting_id: string; text: string; language?: string;
      translated_text?: string; target_language?: string }>({
    mutationFn: (body) => api.post('/settings/voice-meeting/transcript', { body }),
    onSettled: (_r, _e, body) => qc.invalidateQueries(
      { queryKey: ['voice-transcript', body.meeting_id] }),
  });
};
export const useVoiceMeetingRuntime = () =>
  useQuery({ queryKey: ['voice-meeting-runtime'], retry: false,
    queryFn: () => api.get<VoiceMeetingRuntime>('/settings/voice-meeting/runtime') });
export const useTranscribeVoice = () =>
  useMutation<{ text: string; language: string | null; provider: string }, ApiError,
    { audio_base64: string; mime: string; language?: string }>({
    mutationFn: (body) => api.post('/settings/voice-meeting/transcribe', { body }),
  });
export const useTranslateVoice = () =>
  useMutation<{ text: string; target_language: string; provider: string }, ApiError,
    { text: string; source_language?: string; target_language: string }>({
    mutationFn: (body) => api.post('/settings/voice-meeting/translate', { body }),
  });
