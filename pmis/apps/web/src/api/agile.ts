import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** FT-28/FT-29/FT-30 (4285): sprints, backlog, sprint report, burndown/burnup + cumulative-flow series, velocity. */
export interface Sprint {
  id: string; name: string; goal: string | null; region_id: number; starts_on: string; ends_on: string;
  status: 'planned' | 'active' | 'completed' | 'cancelled'; capacity_points: number | null;
  items: number; scope_points: number; done_points: number; version: number;
}
export interface SprintItem {
  id: string; task_id: string; points: number; status: string; site_code: string; site_name: string | null;
  task_code: string; task_name: string; task_state: string; due_date: string | null;
}
export interface BacklogItem { task_id: string; site_code: string; site_name: string | null; task_code: string; task_name: string; state: string; due_date: string | null }
export interface AgileSettings {
  enabled: boolean; default_length_days: number; max_length_days: number; allow_scope_change_after_start: boolean; velocity_window: number;
  updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean;
}
export const ITEM_STATUSES = ['todo', 'in_progress', 'in_review', 'blocked', 'done'] as const;
export interface SprintDay {
  date: string; scope_points: number; done_points: number; remaining_points: number;
  todo: number; in_progress: number; in_review: number; blocked: number; done: number;
}
export interface SprintReport {
  sprint: Sprint; committed_points: number; scope_points: number; done_points: number; remaining_points: number;
  completion_pct: number; done_items: number; carried_over_items: number;
  scope_added_points: number; scope_removed_points: number;
  by_status: Record<string, { items: number; points: number }>;
}

export const useSprints = (regionId?: number) =>
  useQuery({ queryKey: ['agile', 'sprints', regionId ?? null], queryFn: () => api.get<{ items: Sprint[] }>('/agile/sprints', { query: { region_id: regionId } }) });
export const useSprintDetail = (id: string | null) =>
  useQuery({ queryKey: ['agile', 'sprint', id], enabled: !!id, queryFn: () => api.get<{ sprint: Sprint; items: SprintItem[] }>(`/agile/sprints/${id}`) });
export const useSprintReport = (id: string | null) =>
  useQuery({ queryKey: ['agile', 'report', id], enabled: !!id, queryFn: () => api.get<SprintReport>(`/agile/sprints/${id}/report`) });
export const useSprintSeries = (id: string | null) =>
  useQuery({ queryKey: ['agile', 'series', id], enabled: !!id, queryFn: () => api.get<{ days: SprintDay[] }>(`/agile/sprints/${id}/series`) });
export const useVelocity = (regionId: number) =>
  useQuery({ queryKey: ['agile', 'velocity', regionId], queryFn: () => api.get<{ average_done_points: number; sprints: { sprint_id: string; name: string; done_points: number }[] }>('/agile/velocity', { query: { region_id: regionId } }) });

export const useSprintTransition = () => {
  const qc = useQueryClient();
  return useMutation<Sprint, ApiError, { id: string; to: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/agile/sprints/${id}/transition`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['agile'] }); },
  });
};
export const useSprintItemStatus = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { itemId: string; status?: string; points?: number; reason: string }>({
    mutationFn: ({ itemId, ...body }) => api.patch(`/agile/sprint-items/${itemId}`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['agile'] }); },
  });
};
export const useAgileSettings = () => useQuery({ queryKey: ['agile-settings'], queryFn: () => api.get<AgileSettings>('/settings/agile'), staleTime: 60_000 });
export const useSetAgileSettings = () => {
  const qc = useQueryClient();
  return useMutation<AgileSettings, ApiError, { version: number; enabled: boolean; default_length_days: number; max_length_days: number; allow_scope_change_after_start: boolean; velocity_window: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/agile', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['agile-settings'] }); void qc.invalidateQueries({ queryKey: ['agile'] }); },
  });
};
export const useBacklog = (regionId: number) =>
  useQuery({ queryKey: ['agile', 'backlog', regionId], queryFn: () => api.get<{ items: BacklogItem[] }>('/agile/backlog', { query: { region_id: regionId } }) });
export const useCreateSprint = () => {
  const qc = useQueryClient();
  return useMutation<Sprint, ApiError, { name: string; goal?: string; region_id: number; starts_on: string; ends_on: string; capacity_points?: number; reason: string }>({
    mutationFn: (body) => api.post<Sprint>('/agile/sprints', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['agile'] }); },
  });
};
export const useAddSprintItem = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { sprintId: string; task_id: string; points: number; reason: string }>({
    mutationFn: ({ sprintId, ...body }) => api.post(`/agile/sprints/${sprintId}/items`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['agile'] }); },
  });
};
export const useRemoveSprintItem = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { itemId: string; reason: string }>({
    mutationFn: ({ itemId, ...body }) => api.del(`/agile/sprint-items/${itemId}`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['agile'] }); },
  });
};

/** Hybrid delivery settings (9926): explicit waterfall/agile/hybrid mode per scope. Off by default. */
export interface AgileHybridSettings {
  enabled: boolean; default_mode: string; modes: string[]; cadences: string[];
  require_gate_review: boolean; allow_mode_change: boolean;
  hybrid_gate_sprint_mapping: { gate_code: string; sprint_cadence: string }[];
}
export interface AgileHybridSettingsState { settings: AgileHybridSettings; version: number; updated_at: string | null }
export const useAgileHybridSettings = () =>
  useQuery({ queryKey: ['agile-hybrid-settings'], queryFn: () => api.get<AgileHybridSettingsState>('/agile/hybrid/settings') });
export const useSetAgileHybridSettings = () => {
  const qc = useQueryClient();
  return useMutation<AgileHybridSettingsState, ApiError, { settings: AgileHybridSettings; reason: string; version?: number }>({
    mutationFn: (body) => api.put('/agile/hybrid/settings', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['agile-hybrid-settings'] }); },
  });
};
