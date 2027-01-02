import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

interface SwitchStatus { key: string; description: string | null; on: boolean; badge_en: string; badge_ar: string; default: string }
interface SettingCoverage { key: string; description: string | null; page_route: string | null; sql_only: boolean }
interface BackendDoor { door: string; kind: 'api' | 'sql' | 'job'; ui_route: string | null; label_en: string; label_ar: string }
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
interface ClientErrorAlert { id: string; created_at: string; message: string; route: string; report_count: number; window_minutes: number; status: string; escalation_count?: number; last_escalated_at?: string | null; next_escalation_at?: string | null }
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
export interface ExternalMonitorSettings {
  enabled: boolean; heartbeat_interval_minutes: number; failure_threshold: number;
  alert_cooldown_minutes: number; escalation_after_minutes: number;
  escalation_repeat_minutes: number; escalation_max_repeats: number;
  retention_days: number; timeout_ms: number; alert_on_recovery: boolean;
  include_health_words: boolean; has_heartbeat_url: boolean; has_alert_url: boolean;
  can_edit: boolean;
  providers?: { provider: string; enabled: boolean; base_url: string; routing_key: string; project_id: string; secret_configured: boolean }[];
  state?: { consecutive_failures?: number; last_ok_at?: string | null; last_fail_at?: string | null };
  dead_letter_count?: number;
  recent?: { at: string; kind: string; ok: boolean; status_code: number | null; error_code?: string | null; latency_ms?: number | null; attempt?: number; delivery_state?: 'delivered' | 'retry_pending' | 'dead_letter' | 'not_configured' }[];
}
export const useExternalMonitorSettings = () =>
  useQuery({ queryKey: ['external-monitor-settings'], retry: false, queryFn: () => api.get<ExternalMonitorSettings>('/settings/external-monitoring') });
export function useSaveExternalMonitorSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown> & { reason: string }) =>
      api.put<ExternalMonitorSettings>('/settings/external-monitoring', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['external-monitor-settings'] }),
  });
}
export function useTestExternalMonitor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ results: Record<string, { configured: boolean; ok?: boolean; attempts?: number; delivery_state?: string }> }>('/settings/external-monitoring/test', { body: {} }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['external-monitor-settings'] }),
  });
}
export function useDeleteExternalMonitorProvider() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { provider: string; reason: string }) =>
      api.del<{ provider: string; deleted: boolean; links_deleted: number }>(
        `/settings/external-monitoring/providers/${v.provider}`, { body: { reason: v.reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['external-monitor-settings'] }),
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

export interface ApiPerfSettings {
  enabled: boolean; sample_rate_percent: number; retention_days: number;
  flush_interval_seconds: number; max_buffer_samples: number; config_refresh_seconds: number;
  budget_mode: 'warn' | 'enforce'; budget_max_queries: number; budget_max_db_ms: number;
  budget_max_total_ms: number; nplus1_enabled: boolean; nplus1_threshold: number;
  alerts_enabled: boolean; alert_window_minutes: number; alert_min_occurrences: number;
  alert_channels: string[]; regression_enabled: boolean; regression_recent_minutes: number;
  regression_baseline_hours: number; regression_min_samples: number;
  regression_ratio_percent: number; regression_min_delta_ms: number;
  regression_cooldown_minutes: number; excluded_routes: string[];
  can_edit: boolean; badge_en: string; badge_ar: string;
}
interface ApiPerfRoute {
  method: string; route: string; samples: number; p50_ms: number; p95_ms: number; p99_ms: number;
  db_p95_ms: number; app_p95_ms: number; avg_queries: number; max_queries: number;
  nplus1_requests: number; budget_breaches: number;
}
interface ApiPerfAlert {
  id: string; created_at: string; kind: string; method: string; route: string;
  fingerprint: string | null; occurrences: number; window_minutes: number;
  notified: boolean; status: string;
}
interface ApiPerfSummary { settings: ApiPerfSettings; window_hours: number; routes: ApiPerfRoute[]; alerts: ApiPerfAlert[] }

/** API performance measurement (11987): settings, per-route percentiles and aggregated alerts. */
export const useApiPerf = (windowHours = 24) =>
  useQuery({ queryKey: ['api-perf', windowHours], retry: false, queryFn: () => api.get<ApiPerfSummary>('/settings/api-perf', { query: { window_hours: windowHours } }) });
export function useSaveApiPerf() {
  const qc = useQueryClient();
  return useMutation({
    // The door rejects unknown keys, so the read-only badge/can_edit fields never go back.
    mutationFn: (body: ApiPerfSettings & { reason: string }) => {
      const settings = { ...body } as Record<string, unknown>;
      delete settings.can_edit; delete settings.badge_en; delete settings.badge_ar;
      return api.put<ApiPerfSettings>('/settings/api-perf', { body: settings });
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['api-perf'] }),
  });
}
export function useAckApiPerfAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; reason: string }) =>
      api.post<ApiPerfSummary>(`/settings/api-perf/alerts/${v.id}/ack`, { body: { reason: v.reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['api-perf'] }),
  });
}

/** ARC-21 release signing (Master decisions 804/806/808): public state only.
 * REPLACE stays a temporary unsigned draft until the first production release,
 * conditional on complete signing, offline-vault custody and tests; the private
 * key never enters this system. */
export interface ReleaseSigningSettings {
  mode: 'unsigned_draft' | 'signed'; key_custody: 'offline_vault'; rotation_days: number;
  public_key_fingerprint: string | null; embedded_public_key: 'REPLACE' | 'embedded';
  trust_bundle_version: number; active_key_id: string | null;
  verdict: { ok: boolean; reason: string };
  generation: string; rotation: string; signing: string; trust_bundle: string; verification: string;
}
export const useReleaseSigningSettings = () =>
  useQuery({ queryKey: ['release-signing-settings'], retry: false, queryFn: () => api.get<ReleaseSigningSettings>('/settings/release-signing') });
export function useSaveReleaseSigningSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Omit<ReleaseSigningSettings, 'verdict' | 'generation' | 'rotation' | 'signing' | 'trust_bundle' | 'verification'> & { reason: string }) =>
      api.put<ReleaseSigningSettings>('/settings/release-signing', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['release-signing-settings'] }),
  });
}
