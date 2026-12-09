import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.531: personal notification settings. Own row only; the database re-checks everything. */
export interface NotificationTypePref { code: string; label_en: string; label_ar: string; kind: string; category: string; mandatory: boolean; in_app: boolean; email: boolean }
export interface NotificationDnd { enabled: boolean; start: number; end: number; days: number[]; timezone: string | null; effective_timezone: string }
export type DigestFrequency = 'default' | 'daily' | 'weekly' | 'off';
export interface NotificationPrefs {
  version: number; digest_frequency?: DigestFrequency; types: NotificationTypePref[]; dnd: NotificationDnd; snooze_until: string | null; quiet_now: boolean;
  org: { allow_personal: boolean; allow_dnd: boolean; dedupe_minutes: number };
}
export interface NotificationDecision { id: number; kind: string; channel: string; reason: 'type_off' | 'duplicate' | 'quiet_mail'; title: string | null; link: string | null; created_at: string }
export interface NotificationPersonalSettings { allow_personal: boolean; allow_dnd: boolean; dedupe_minutes: number; decision_retention_days: number; version: number }
export interface NotificationPrefsInput {
  digest_frequency?: DigestFrequency;
  types?: Record<string, { in_app?: boolean; email?: boolean }>;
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

/** Contract 0.15.1010: notify-only escalation steps (System Admin, audited). */
export interface EscalationStep { kind: string; after_hours: number; to_manager?: boolean; to_role?: string; max_steps?: number }
export interface NotificationEscalation { version: number; steps: EscalationStep[] }
export const useNotificationEscalation = () => useQuery({ queryKey: ['notificationEscalation'], queryFn: () => api.get<NotificationEscalation>('/admin/notification-escalation') });
export const useSetNotificationEscalation = () => {
  const qc = useQueryClient();
  return useMutation<NotificationEscalation, ApiError, { version: number; body: { steps: EscalationStep[]; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/notification-escalation', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['notificationEscalation'] }); },
  });
};

/** Contract 0.15.4269 (FT-24): one preset per channel, and the daily due-date summary e-mail. Own rows only; both off or "default" until a person chooses. */
export type NotificationChannel = 'inbox' | 'email' | 'browser' | 'mobile';
export type NotificationPreset = 'default' | 'focused' | 'mentions' | 'custom' | 'off';
export interface ChannelPreset { channel: NotificationChannel; preset: NotificationPreset; types: Record<string, boolean>; version: number }
export interface DueSummarySettings { enabled: boolean; hour: number; scope: 'assigned' | 'followed'; timezone: string | null; version: number }

const PRESET_KEY = ['notificationPresets'];
export const useMyNotificationPresets = () => useQuery({ queryKey: PRESET_KEY, queryFn: () => api.get<{ channels: ChannelPreset[] }>('/me/notification-presets').then((r) => r.channels) });
export const useSetNotificationPreset = () => {
  const qc = useQueryClient();
  return useMutation<{ channels: ChannelPreset[] }, ApiError, { version: number; body: { channel: NotificationChannel; preset: NotificationPreset; types?: Record<string, boolean> } }>({
    mutationFn: ({ version, body }) => api.put('/me/notification-presets', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: PRESET_KEY }); void qc.invalidateQueries({ queryKey: KEY }); },
  });
};
const DUE_KEY = ['dueSummary'];
export const useMyDueSummary = () => useQuery({ queryKey: DUE_KEY, queryFn: () => api.get<DueSummarySettings>('/me/due-summary') });
export const useSaveDueSummary = () => {
  const qc = useQueryClient();
  return useMutation<DueSummarySettings, ApiError, { version: number; body: Partial<Pick<DueSummarySettings, 'enabled' | 'hour' | 'scope' | 'timezone'>> }>({
    mutationFn: ({ version, body }) => api.put('/me/due-summary', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: DUE_KEY }); },
  });
};
