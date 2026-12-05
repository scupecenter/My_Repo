import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** FT-28/FT-29/FT-30 (4285): sprints, backlog, sprint report, burndown/burnup + cumulative-flow series, velocity. */
export interface Sprint {
  id: string; name: string; goal: string | null; region_id: number; starts_on: string; ends_on: string;
  status: 'planned' | 'active' | 'completed' | 'cancelled'; capacity_points: number | null;
  items: number; scope_points: number; done_points: number; version: number;
}
export interface SprintItem {
  id: string; task_id: string; points: number; status: string; site_code: string; site_name: string;
  task_code: string; task_name: string; task_state: string; due_date: string | null;
}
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
  return useMutation<unknown, ApiError, { itemId: string; status: string; reason: string }>({
    mutationFn: ({ itemId, ...body }) => api.patch(`/agile/sprint-items/${itemId}`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['agile'] }); },
  });
};
