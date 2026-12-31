import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** CORE-13: operations cards for the six formerly API-only doors. */
export interface WorkerRow {
  host: string; role: string; version: string; pid: number;
  started_at: string; last_seen: string; stale: boolean;
}
export interface OpsHealth {
  workers: { items?: WorkerRow[]; worker_alive?: boolean };
  queues: { queues?: { table: string; rows: number }[] };
  replication: Record<string, unknown>;
  siem: { items?: { stream: string; last_id: number; last_error: string | null }[] };
  perf_triggers: Record<string, unknown>;
  standby: { enabled: boolean; max_lag_seconds: number };
  cache_bus?: { channel: string; listening: boolean; groups: Record<string, number>;
    events: number; last_group: string | null; last_event_at: string | null };
}

export const useOpsHealth = () =>
  useQuery({ queryKey: ['settings', 'system-health', 'processes'], retry: false,
    queryFn: () => api.get<OpsHealth>('/settings/system-health/processes') });

export const useReplication = () =>
  useQuery({ queryKey: ['settings', 'system-health', 'replication'], retry: false,
    queryFn: () => api.get<{ replication: Record<string, unknown>; standby: OpsHealth['standby'] }>(
      '/settings/system-health/replication') });

export function useGovernanceDispatch() {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, void>({
    mutationFn: () => api.post('/settings/system-health/governance-dispatch'),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['settings', 'system-health'] }),
  });
}

export function usePartitionMaintain() {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, void>({
    mutationFn: () => api.post('/settings/system-health/partition-maintain'),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['settings', 'system-health'] }),
  });
}
