import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

export interface SwitchStatus { key: string; description: string | null; on: boolean; badge_en: string; badge_ar: string; default: string }
export interface SettingCoverage { key: string; description: string | null; page_route: string | null; sql_only: boolean }
export interface BackendDoor { door: string; kind: 'api' | 'sql' | 'job'; ui_route: string | null; label_en: string; label_ar: string }
export interface SettingsCoverage {
  switches: { items: SwitchStatus[] };
  settings: { total: number; sql_only: number; items: SettingCoverage[] };
  backend: { total: number; without_ui: number; items: BackendDoor[] };
}
export interface BackendDoorInput { door: string; kind: BackendDoor['kind']; ui_route: string; label_en: string; label_ar: string; reason: string }

/** Report2 F5/F6/F7: switch badges, settings-page coverage and backend doors without UI (SQL doors #3420). */
export const useSettingsCoverage = () =>
  useQuery({ queryKey: ['settings-coverage'], retry: false, queryFn: () => api.get<SettingsCoverage>('/settings/coverage') });

export function useRegisterBackendDoor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BackendDoorInput) => api.post<{ backend: SettingsCoverage['backend'] }>('/settings/coverage/backend-doors', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['settings-coverage'] }),
  });
}

export interface ClientErrorSettings {
  enabled: boolean; alert_threshold: number; alert_window_minutes: number;
  daily_quota: number; per_user_per_minute: number; per_ip_per_minute: number;
  retention_days: number | null; notify_admins_on_alert: boolean; can_edit: boolean;
  escalation_enabled: boolean; escalation_after_minutes: number;
  escalation_repeat_minutes: number; escalation_max_repeats: number;
}
export interface ClientErrorAlert { id: string; created_at: string; message: string; route: string; report_count: number; window_minutes: number; status: string; escalation_count?: number; last_escalated_at?: string | null; next_escalation_at?: string | null }
export interface HealthCheckSettings {
  check_storage: boolean; check_migrations: boolean; check_pdf: boolean; check_mail: boolean;
  check_integrity: boolean; check_jobs: boolean; storage_timeout_ms: number;
  jobs_failed_window_hours: number; jobs_failed_threshold: number; integrity_unknown_degraded: boolean;
  alert_cadence_minutes: number; backup_check_hours: number; purge_interval_hours: number; can_edit: boolean;
}
export const useHealthCheckSettings = () =>
  useQuery({ queryKey: ['health-check-settings'], retry: false, queryFn: () => api.get<HealthCheckSettings>('/settings/health-checks') });
export function useSaveHealthCheckSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<HealthCheckSettings> & { reason: string }) =>
      api.put<HealthCheckSettings>('/settings/health-checks', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['health-check-settings'] }); void qc.invalidateQueries({ queryKey: ['health'] }); },
  });
}
export const useClientErrorSettings = () =>
  useQuery({ queryKey: ['client-error-settings'], retry: false, queryFn: () => api.get<ClientErrorSettings>('/settings/client-errors') });
export function useSaveClientErrorSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<ClientErrorSettings> & { reason: string }) =>
      api.put<ClientErrorSettings>('/settings/client-errors', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['client-error-settings'] }),
  });
}
export const useClientErrorAlerts = () =>
  useQuery({ queryKey: ['client-error-alerts'], retry: false, queryFn: () => api.get<{ items: ClientErrorAlert[] }>('/settings/client-errors/alerts') });
export function useAckClientErrorAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; reason: string }) =>
      api.post<{ items: ClientErrorAlert[] }>(`/settings/client-errors/alerts/${v.id}/ack`, { body: { reason: v.reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['client-error-alerts'] }),
  });
}
