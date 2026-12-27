import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Activation settings: payment gateway, signed-license vendor key, added languages. */
type PaymentGatewaySettings = {
  enabled: boolean; provider: 'stripe' | 'paypal' | 'generic';
  environment: 'test' | 'production'; base_url: string; client_id: string;
  has_secret: boolean; currency: string; test_path: string; checkout_path: string;
  has_webhook_secret: boolean; status_path: string; refund_path: string; cancel_path: string;
  settlement_timeout_minutes: number;
  min_amount_minor: number; max_amount_minor: number;
  allowed_currencies: string[]; allowed_countries: string[];
  three_d_secure: 'off' | 'when_supported' | 'required';
  marketplace_enabled: boolean; marketplace_seller_id: string; marketplace_fee_bps: number;
  tested_fingerprint: string | null; tested_at: string | null;
  secret_generation: number; secret_rotated_at: string | null; secret_revoked_at: string | null;
};
export type PaymentSettings = PaymentGatewaySettings & {
  gateways: PaymentGatewaySettings[]; default_gateway: string;
  card_storage: 'never'; version: number;
};
type PaymentSecretMeta = { secret_generation: number; secret_rotated_at: string | null; secret_revoked_at: string | null };
// base_url is optional on a save (PaymentSettingsInput in the contract): absent means
// the provider default, which is also how the wipe resets it.
type PaymentSave = Omit<PaymentSettings, 'has_secret' | 'has_webhook_secret' | 'base_url' | 'gateways' | 'default_gateway' | 'card_storage' | 'secret_generation' | 'secret_rotated_at' | 'secret_revoked_at' | 'tested_fingerprint' | 'tested_at'> & { base_url?: string;
  secret?: string; clear_secret?: boolean;
  webhook_secret?: string; clear_webhook_secret?: boolean; reason: string };
export const usePaymentSettings = () =>
  useQuery({ queryKey: ['activation-payment'], retry: false, queryFn: () => api.get<PaymentSettings & PaymentSecretMeta>('/settings/payment') });
export const useSavePayment = () => {
  const qc = useQueryClient();
  return useMutation<PaymentSettings, ApiError, PaymentSave>({
    mutationFn: ({ version, ...body }) => api.put('/settings/payment', { body, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['activation-payment'] }),
  });
};
export const useTestPayment = () => useMutation<{ ok: boolean; detail: string; fingerprint: string | null }, ApiError, Omit<PaymentSave, 'enabled' | 'reason' | 'version'>>({
  mutationFn: (body) => api.post('/settings/payment/test', { body }),
});
export const useDeletePaymentSettings = () => {
  const qc = useQueryClient();
  return useMutation<{ deleted: boolean; rows_deleted: number }, ApiError, { reason: string }>({
    mutationFn: ({ reason }) => api.del('/settings/payment', { body: { confirm: true, reason } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['activation-payment'] }),
  });
};
export const useRotatePaymentSecret = () => {
  const qc = useQueryClient();
  return useMutation<PaymentSettings & PaymentSecretMeta, ApiError, { secret: string; reason: string; version: number; provider?: string; environment?: string }>({
    mutationFn: ({ version, ...body }) => api.post('/settings/payment/rotate-secret', { body, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['activation-payment'] }),
  });
};
export const useRevokePaymentSecret = () => {
  const qc = useQueryClient();
  return useMutation<PaymentSettings & PaymentSecretMeta, ApiError, { reason: string; version: number; provider?: string; environment?: string }>({
    mutationFn: ({ version, ...body }) => api.post('/settings/payment/revoke-secret', { body: { confirm: true, ...body }, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['activation-payment'] }),
  });
};
type PaymentCheckout = { id: string | null; url: string; provider: string;
  invoice_id: string; settlement_state: string; duplicate: boolean };
export const useCheckout = () => useMutation<PaymentCheckout, ApiError,
  { invoice_id: string; idempotency_key: string; success_url: string; cancel_url: string; reason: string; provider?: string; environment?: string }>({
  mutationFn: (body) => api.post('/settings/payment/checkout', { body }),
});
export const useSettlementStatus = () => useMutation<{ invoice_id: string; settlement_state: string }, ApiError,
  { invoice_id: string; reason: string }>({
  mutationFn: (body) => api.post('/settings/payment/settlement/status', { body }),
});
export const useRefundPayment = () => useMutation<
  { invoice_id: string; settlement_state: string; refunded_amount_minor: number }, ApiError,
  { invoice_id: string; amount_minor?: number; confirm: true; reason: string }>({
  mutationFn: (body) => api.post('/settings/payment/refund', { body }),
});
export const useCancelPayment = () => useMutation<
  { invoice_id: string; settlement_state: string }, ApiError,
  { invoice_id: string; confirm: true; reason: string }>({
  mutationFn: (body) => api.post('/settings/payment/cancel', { body }),
});

export type PaymentDispute = { id: string; state: string; amount_minor: number | null; currency: string; reason: string; charge_ref: string };
export const useListDisputes = () => useMutation<
  { provider: string; environment: string; items: PaymentDispute[]; next_cursor: string | null }, ApiError,
  { provider: string; environment?: string; limit?: number; cursor?: string; reason: string }>({
  mutationFn: (body) => api.post('/settings/payment/disputes/list', { body }),
});
export const useDisputeAction = () => useMutation<
  { invoice_id: string; dispute_id: string; dispute_state: string; duplicate: boolean }, ApiError,
  { invoice_id: string; dispute_id: string; action: 'accept' | 'evidence'; evidence_text: string; confirm: true; reason: string }>({
  mutationFn: (body) => api.post('/settings/payment/disputes/action', { body }),
});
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
