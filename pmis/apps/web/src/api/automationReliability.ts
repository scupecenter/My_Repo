import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** OPS-01..OPS-05 (migration 12704): Settings > Alerts > Automation reliability. */

export interface ReliabilitySettings {
  enabled: boolean;
  echo_guard_enabled: boolean;
  default_max_hop_depth: number;
  max_hop_depth_ceiling: number;
  conflict_default_strategy: 'pmis_wins' | 'external_wins' | 'manual_review';
  conflict_review_sla_hours: number;
  saga_max_attempts_default: number;
  saga_retry_minutes: number;
  saga_compensation_alert: boolean;
  ownership_transfer_enabled: boolean;
  dry_run_max_targets: number;
  dry_run_required_before_activation: boolean;
  dry_run_valid_hours: number;
  version: number;
}

interface ConflictPolicy {
  id: string; connector_key: string; record_type: string; field_key: string | null;
  strategy: ReliabilitySettings['conflict_default_strategy']; enabled: boolean; version: number;
}
interface ConflictReviewItem {
  id: string; connector_key: string; record_type: string; record_id: string; field_key: string;
  pmis_value: unknown; external_value: unknown; status: string; created_at: string;
}
interface SagaStep {
  id: string; seq: number; step_key: string; compensation_key: string | null; status: string;
  attempts: number; max_attempts: number; last_error: string | null; next_retry_at: string | null;
}
interface Saga {
  id: string; code: string; status: string; correlation_id: string;
  created_at: string; finished_at: string | null; steps: SagaStep[];
}
interface ServiceIdentity {
  id: string; code: string; name_en: string; name_ar: string;
  owner_user_id: string | null; fallback_owner_user_id: string | null;
  scopes: string[]; enabled: boolean; expires_at: string | null; version: number;
}
interface JournalRow {
  correlation_id: string; origin_actor: string; actor: string; source: string; event: string;
  subject_key: string; hop_depth: number; max_hop_depth: number; decision: string;
  reason: string | null; created_at: string;
}
export interface ReliabilityData {
  settings: ReliabilitySettings;
  counts: Record<string, number>;
  journal: JournalRow[];
  policies: ConflictPolicy[];
  review_queue: ConflictReviewItem[];
  sagas: Saga[];
  identities: ServiceIdentity[];
  job_ownership: { job_code: string; owner_user_id: string | null; fallback_owner_user_id: string | null; service_identity_id: string | null; version: number }[];
  transfers: { id: string; subject_kind: string; subject_key: string; from_user_id: string | null; to_user_id: string | null; reason: string; created_at: string }[];
  dry_runs: { id: string; rule_id: string | null; rule_code: string | null; target_count: number; notification_count: number; created_at: string }[];
  catalogue: {
    strategies: string[];
    identity_scopes: string[];
    jobs: { code: string; is_active: boolean }[];
    rules: { id: string; code: string; enabled: boolean }[];
    users: { id: string; name: string }[];
  };
}
export interface DryRunReport {
  id: string; dry_run: boolean; executed: boolean; rule_code: string | null;
  target_count: number; notification_count: number;
  targets: { period_key: string; target: string; target_kind: string }[];
  notifications: { action: string; recipients: number }[];
  note: string;
}

const BASE = '/settings/automation-reliability';
export const useAutomationReliability = (enabled: boolean) => useQuery({
  queryKey: ['automationReliability'],
  queryFn: () => api.get<ReliabilityData>(BASE),
  enabled,
});

function useReliabilityMutation<T, V>(fn: (v: V) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation<T, ApiError, V>({
    mutationFn: fn,
    onSettled: () => void qc.invalidateQueries({ queryKey: ['automationReliability'] }),
  });
}

export const useSaveReliabilitySettings = () => useReliabilityMutation(
  (body: Omit<ReliabilitySettings, 'version'> & { reason: string }) =>
    api.put<ReliabilitySettings>(`${BASE}/settings`, { body }));
export const useSaveConflictPolicy = () => useReliabilityMutation(
  (v: { id?: string; body: Record<string, unknown> }) => (v.id
    ? api.put<ConflictPolicy>(`${BASE}/conflict-policies/${v.id}`, { body: v.body })
    : api.post<ConflictPolicy>(`${BASE}/conflict-policies`, { body: v.body })));
export const useDeleteConflictPolicy = () => useReliabilityMutation(
  (v: { id: string; reason: string }) =>
    api.del<{ id: string; deleted: boolean }>(`${BASE}/conflict-policies/${v.id}`, { body: { reason: v.reason } }));
export const useDecideConflict = () => useReliabilityMutation(
  (v: { id: string; choice: 'pmis' | 'external' | 'reject'; reason: string }) =>
    api.post<Record<string, unknown>>(`${BASE}/conflict-review/${v.id}/decisions`, { body: { choice: v.choice, reason: v.reason } }));
export const useSaveServiceIdentity = () => useReliabilityMutation(
  (v: { id?: string; body: Record<string, unknown> }) => (v.id
    ? api.put<ServiceIdentity>(`${BASE}/service-identities/${v.id}`, { body: v.body })
    : api.post<ServiceIdentity>(`${BASE}/service-identities`, { body: v.body })));
export const useSaveJobOwnership = () => useReliabilityMutation(
  (body: Record<string, unknown>) => api.put<Record<string, unknown>>(`${BASE}/job-ownership`, { body }));
export const useTransferOwnership = () => useReliabilityMutation(
  (body: { user_id: string; reason: string }) =>
    api.post<Record<string, unknown>>(`${BASE}/ownership-transfers`, { body }));
export const useDryRun = () => useReliabilityMutation(
  (body: Record<string, unknown>) => api.post<DryRunReport>(`${BASE}/dry-runs`, { body }));
