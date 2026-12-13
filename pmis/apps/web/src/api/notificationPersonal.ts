import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.531: personal notification settings. Own row only; the database re-checks everything. */
export const NOTIFICATION_CHANNELS = ['in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat'] as const;
export type NotificationChannelKey = (typeof NOTIFICATION_CHANNELS)[number];
export interface NotificationTypePref { code: string; label_en: string; label_ar: string; kind: string; category: string; mandatory: boolean; in_app: boolean; email: boolean; channels?: Record<string, boolean> }
export interface CustomChannelPref { key: string; label_en: string; label_ar: string; enabled: boolean }
export interface NotificationDnd { enabled: boolean; start: number; end: number; days: number[]; timezone: string | null; effective_timezone: string }
export type PersonalChannel = 'whatsapp' | 'sms' | 'telegram' | 'web_push';
export type DigestFrequency = 'default' | 'daily' | 'weekly' | 'off';
export interface NotificationPrefs {
  version: number; digest_frequency?: DigestFrequency; digest_hour?: number | null; digest_weekday?: number | null; types: NotificationTypePref[]; dnd: NotificationDnd; snooze_until: string | null; quiet_now: boolean;
  /** 0.15.4039: the messenger channels this person does not want on their own phone, and the channels the organisation sends to the recipient on. */
  channel_optout?: PersonalChannel[]; recipient_channels?: PersonalChannel[];
  /** 0.15.9651: admin-defined channels, extra personal-choice columns. */
  custom_channels?: CustomChannelPref[];
  org: { allow_personal: boolean; allow_dnd: boolean; dedupe_minutes: number };
}
export interface NotificationDecision { id: number; kind: string; channel: string; reason: 'type_off' | 'duplicate' | 'quiet_mail' | 'duplicate_grouped'; title: string | null; link: string | null; created_at: string }
export interface NotificationPersonalSettings { allow_personal: boolean; allow_dnd: boolean; dedupe_minutes: number; decision_retention_days: number; version: number }
export interface NotificationPrefsInput {
  digest_frequency?: DigestFrequency;
  digest_hour?: number | null;
  digest_weekday?: number | null;
  channel_optout?: PersonalChannel[];
  types?: Record<string, Record<string, boolean>>;
  dnd?: { enabled?: boolean; start?: number; end?: number; days?: number[]; timezone?: string | null };
}

const KEY = ['notificationPrefs'];
export const useMyNotificationPrefs = () => useQuery({ queryKey: KEY, queryFn: () => api.get<NotificationPrefs>('/me/notification-prefs') });
export const useMyNotificationDecisions = () => useQuery({ queryKey: ['notificationDecisions'], queryFn: () => api.get<{ items: NotificationDecision[] }>('/me/notification-prefs/decisions').then((r) => r.items) });

export const useSaveNotificationPrefs = () => {
  const qc = useQueryClient();
  return useMutation<NotificationPrefs, ApiError, { version: number; body: NotificationPrefsInput }>({
    mutationFn: ({ version, body }) => api.put('/me/notification-prefs', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: KEY }); },
  });
};
export const useSnoozeNotifications = () => {
  const qc = useQueryClient();
  return useMutation<NotificationPrefs, ApiError, { until: string | null }>({
    mutationFn: (body) => api.post('/me/notification-prefs/snooze', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: KEY }); },
  });
};
export const useTestNotification = () => {
  const qc = useQueryClient();
  return useMutation<{ notification_id: string; quiet_now: boolean }, ApiError, void>({
    mutationFn: () => api.post('/me/notification-prefs/test'),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['notifications'] }); void qc.invalidateQueries({ queryKey: ['notificationDecisions'] }); },
  });
};

export const useNotificationPersonalSettings = () => useQuery({ queryKey: ['notificationPersonalSettings'], queryFn: () => api.get<NotificationPersonalSettings>('/admin/notification-personal') });
export const useSetNotificationPersonalSettings = () => {
  const qc = useQueryClient();
  return useMutation<NotificationPersonalSettings, ApiError, { version: number; body: Partial<Omit<NotificationPersonalSettings, 'version'>> & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/notification-personal', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['notificationPersonalSettings'] }); void qc.invalidateQueries({ queryKey: KEY }); },
  });
};

/** Contract 0.15.9652: the quiet-time summary and the channel digest (System Admin, audited, both off by default). */
export interface NotificationQuietSummary { version: number; quiet_summary: boolean; channel_digest: boolean; channel_digest_hour?: number; channel_digest_weekday?: number; channel_digest_channels?: string[] }
export const useNotificationQuietSummary = () => useQuery({ queryKey: ['notificationQuietSummary'], queryFn: () => api.get<NotificationQuietSummary>('/admin/notification-quiet-summary') });
export const useSetNotificationQuietSummary = () => {
  const qc = useQueryClient();
  return useMutation<NotificationQuietSummary, ApiError, { version: number; body: { quiet_summary: boolean; channel_digest: boolean; channel_digest_hour?: number; channel_digest_weekday?: number; channel_digest_channels?: string[]; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/notification-quiet-summary', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['notificationQuietSummary'] }); },
  });
};

/** Contract 0.15.9652: the channel-failure feed to escalation (System Admin, audited, off by default). */
export interface NotificationChannelFailure { version: number; enabled: boolean; escalate_after_dead: number; notify_system_admins: boolean; automation_event: boolean }
export const useNotificationChannelFailure = () => useQuery({ queryKey: ['notificationChannelFailure'], queryFn: () => api.get<NotificationChannelFailure>('/admin/notification-channel-failure') });
export const useSetNotificationChannelFailure = () => {
  const qc = useQueryClient();
  return useMutation<NotificationChannelFailure, ApiError, { version: number; body: { enabled: boolean; escalate_after_dead: number; notify_system_admins: boolean; automation_event: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/notification-channel-failure', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['notificationChannelFailure'] }); },
  });
};

/** Contract 0.15.9653: grouping of repeated same-state alerts (System Admin, audited, off by default; urgent/escalation always bypass). */
export interface NotificationAlertDedupe { version: number; enabled: boolean; window_minutes: number; grouping_keys: string[]; urgent_bypass: boolean; metrics?: { hours: number; delivered: number; grouped: number; noise_removed_pct: number; escalation_delivered: number; escalation_grouped: number; lost_escalation: number } }
export const useNotificationAlertDedupe = () => useQuery({ queryKey: ['notificationAlertDedupe'], queryFn: () => api.get<NotificationAlertDedupe>('/admin/notification-alert-dedupe') });
export const useSetNotificationAlertDedupe = () => {
  const qc = useQueryClient();
  return useMutation<NotificationAlertDedupe, ApiError, { version: number; body: { enabled: boolean; window_minutes: number; grouping_keys: string[]; urgent_bypass: true; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/notification-alert-dedupe', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['notificationAlertDedupe'] }); },
  });
};

/** Contract 0.15.1010: notify-only escalation steps (System Admin, audited); 0.15.9652 adds per-step channels/method and quiet-hours respect (defaults off). */
export interface EscalationStep { kind: string; after_hours: number; to_manager?: boolean; to_role?: string; max_steps?: number; channels?: string[]; method?: 'in_app_only' | 'in_app_and_channels'; respect_quiet_hours?: boolean; quiet_hours_action?: 'defer' | 'in_app_only' }
export interface NotificationEscalation { version: number; steps: EscalationStep[] }
export const useNotificationEscalation = () => useQuery({ queryKey: ['notificationEscalation'], queryFn: () => api.get<NotificationEscalation>('/admin/notification-escalation') });
export const useSetNotificationEscalation = () => {
  const qc = useQueryClient();
  return useMutation<NotificationEscalation, ApiError, { version: number; body: { steps: EscalationStep[]; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/notification-escalation', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['notificationEscalation'] }); },
  });
};
