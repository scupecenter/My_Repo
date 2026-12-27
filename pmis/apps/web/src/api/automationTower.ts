import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** Automation Control Tower (99962): one read model + audited actions. */
interface TowerEngine {
  key: string; label_en: string; label_ar: string; save_door: string; job_code: string | null;
  setting: { enabled: boolean; priority: number };
  rules: { id: string; code: string; enabled: boolean; effective_enabled: boolean }[];
  total: number; effective: number; error: string | null;
}
interface TowerJob {
  code: string; label_en: string; label_ar: string; cadence: string; is_active: boolean;
  last_heartbeat: string | null; last_success: string | null; last_outcome: string | null;
  heartbeat: string; success: string; alerts: string[]; retryable: boolean;
}
interface TowerData {
  settings: {
    enabled: boolean; silent_enabled: boolean; notify_admins: boolean;
    heartbeat_stale_minutes: number; success_stale_hours: number; connector_stale_hours: number;
    alert_repeat_hours: number; scan_interval_minutes: number;
    engines: Record<string, { enabled: boolean; priority: number }>;
  };
  can_edit: boolean; health: string;
  engines: TowerEngine[]; jobs: TowerJob[];
  /** Item 29: the one engine priority/conflict policy under the live tower
   * settings, and the exact dispatch decision the runtime takes. */
  engine_conflict_policy?: {
    order: { engine: string; writes: string; priority: number; enabled: boolean }[];
    accepted: string[]; suppressed: string[];
    audit: { refId: string; engine: string; decision: string; reason: string; winnerRefId: string | null }[];
  };
  engine_dispatch_plan?: {
    order: string[]; suppressed: string[];
    audit: { refId: string; engine: string; decision: string; reason: string; winnerRefId: string | null }[];
  };
  connectors: { key: string; display_name_en: string; display_name_ar: string; state: string; health: string; last_seen_at: string | null; freshness: string }[];
  escalation: unknown;
  silent_alerts: { open: number; items: { id: string; kind: string; subject_key: string; state: string; first_seen_at: string; last_seen_at: string }[] };
  slo: {
    enabled: boolean; slo_enabled: boolean;
    exporter: { enabled: boolean; endpoint: string; allow_private_endpoint: boolean;
      auth_header_name: string; max_attempts: number };
    exporter_secret_configured: boolean;
    sample_rate_percent: number;
    readiness: { ready: boolean; problems: string[] };
    open_alerts: number;
    slo: { key: string; state: string; target_percent: number; value: number | null;
           burn_rate_fast: number | null; burn_rate_slow: number | null;
           last_evaluated_at: string; last_event: string | null }[];
  };
  summary: Record<string, number>;
}

export const useAutomationTower = () =>
  useQuery({ queryKey: ['automation-tower'], queryFn: () => api.get<TowerData>('/settings/automation-tower') });

function useTowerMutation<TBody>(fn: (b: TBody) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, TBody>({
    mutationFn: fn,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['automation-tower'] }); },
  });
}

export const useSaveTowerSettings = () =>
  useTowerMutation<{ reason: string; settings: Record<string, unknown> }>(
    (b) => api.put('/settings/automation-tower/settings', { body: b }));
export const useToggleTowerJob = () =>
  useTowerMutation<{ reason: string; code: string; is_active: boolean }>(
    (b) => api.post('/settings/automation-tower/jobs/toggle', { body: b }));
export const useRetryTowerJob = () =>
  useTowerMutation<{ reason: string; code: string }>(
    (b) => api.post('/settings/automation-tower/jobs/retries', { body: b }));
export const useSaveObservabilitySettings = () =>
  useTowerMutation<{ reason: string; settings: Record<string, unknown> }>(
    (b) => api.put('/settings/observability/settings', { body: b }));
export const useTestObservabilityConnection = () =>
  useTowerMutation<{ reason: string; endpoint?: string; allow_private_endpoint?: boolean; secret?: string }>(
    (b) => api.post('/settings/observability/test-connection', { body: b }));
export const useSaveObservabilityExporterSecret = () =>
  useTowerMutation<{ reason: string; secret?: string; clear?: boolean }>(
    (b) => api.post('/settings/observability/exporter-secret', { body: b }));
export const useDeleteObservabilityExporter = () =>
  useTowerMutation<{ reason: string }>(
    (b) => api.del('/settings/observability/exporter', { body: b }));
export const useEvaluateSlo = () =>
  useTowerMutation<{ reason: string }>(
    (b) => api.post('/settings/observability/evaluate', { body: b }));
export const useSilentScan = () =>
  useTowerMutation<{ reason: string }>(
    (b) => api.post('/settings/automation-tower/silent-scan', { body: b }));
