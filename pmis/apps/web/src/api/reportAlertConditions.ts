import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { ConditionGroup } from '../lib/reportAlertConditions';

export interface AlertConditionSettings {
  relative_threshold_pct: number;
  direction: 'increase' | 'decrease' | 'either';
  min_absolute: number;
  max_conditions: number;
  max_depth: number;
  test_before_save: boolean;
  version: number;
}

export interface AlertConditionSet {
  id: string;
  schedule_id: string;
  report_key: string;
  saved_view_id: string | null;
  conditions: ConditionGroup;
  last_value: number | null;
  last_checked_at: string | null;
  last_hit: boolean;
  hits: { value: number; previous_value: number | null; pct_change: number | null; matched: unknown[]; channel: string; created_at: string }[];
}

export interface AlertTestResult {
  hit: boolean;
  value: number;
  previous_value: number | null;
  pct_change: number | null;
  matched: unknown[];
  leaves: { op: string; value: number; fired: boolean }[];
}

/** Advanced alert conditions (C1-13, migration 10320): relative change, and/or groups, alert on a saved view. */
export const useAlertConditionSettings = (enabled = true) =>
  useQuery({
    queryKey: ['report-alert-condition-settings'],
    enabled,
    retry: false,
    queryFn: () => api.get<AlertConditionSettings>('/reports/alert-conditions/settings'),
  });

export const useAlertConditionSet = (scheduleId: string, enabled = true) =>
  useQuery({
    queryKey: ['report-alert-conditions', scheduleId],
    enabled: enabled && scheduleId.length > 0,
    retry: false,
    queryFn: () => api.get<AlertConditionSet>(`/reports/alert-conditions/${scheduleId}`),
  });

export const useSaveAlertConditions = (scheduleId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { report_key: string; saved_view_id?: string | null; conditions: ConditionGroup; reason: string }) =>
      api.put<AlertConditionSet>(`/reports/alert-conditions/${scheduleId}`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-alert-conditions', scheduleId] }),
  });
};

export const useTestAlertConditions = () =>
  useMutation({
    mutationFn: (body: { conditions: ConditionGroup; value: number; previous_value?: number | null }) =>
      api.post<AlertTestResult>('/reports/alert-conditions/test', { body }),
  });

export const useRunAlertConditions = (scheduleId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { value: number; channel?: 'in_app' | 'email' | 'both' }) =>
      api.post<{ hit: boolean; first_run: boolean; paused: boolean }>(`/reports/alert-conditions/${scheduleId}/run`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-alert-conditions', scheduleId] }),
  });
};
