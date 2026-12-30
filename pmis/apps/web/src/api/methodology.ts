import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export type Methodology = 'waterfall' | 'scrum' | 'kanban' | 'hybrid';
export interface MethodologyConfig {
  default_methodology: Methodology;
  hide_irrelevant_tabs: boolean;
  allow_switch_after_start: boolean;
  scrum: { sprint_length_days: number; require_product_owner: boolean; require_scrum_master: boolean; estimation_unit: 'story_points' | 'hours' };
  kanban: {
    wip_limits: { backlog: number; ready: number; in_progress: number; review: number };
    wip_mode: 'warn' | 'block';
    swimlanes: string[];
    service_classes: string[];
    sla_hours: { expedite: number; standard: number; fixed_date: number; intangible: number };
  };
  hybrid: { stage_gates_enabled: boolean; fix_flex_tolerance_percent: number; escalation_authority: string };
  workflow_scheme: string;
  required_roles: string[];
  ai: { suggestions_enabled: boolean; provider: 'local'; human_in_the_loop: true };
  version: number;
}
export interface AgileItem {
  id: string; project_id: string; sprint_id: string | null; release_id: string | null;
  kind: string; title: string; status: string; priority: string;
  story_points: number | null; assignee_id: string | null; board_column: string;
  swimlane: string | null; service_class: string; rank: number; due_at: string | null;
  version: number;
}
export interface AgileSprint {
  id: string; name: string; goal: string | null; status: string;
  starts_on: string | null; ends_on: string | null; capacity_points: number;
  committed_points: number; completed_points: number; velocity_points: number | null;
  retro: Record<string, unknown>; version: number;
}
export interface AgileRelease {
  id: string; name: string; version_label: string | null; status: string;
  target_date: string | null; handover_mode: string; handover_record_ref: string | null;
  site_id: string | null; om_workflow_ref: string | null;
  governance_decision_ref: string | null; scope_change_percent: number; version: number;
}
export interface MethodologyEffective {
  project_id: string; code: string; delivery_methodology: Methodology;
  inherited_default_methodology: Methodology; methodology_source: string;
  handover_mode: string; version: number; config: MethodologyConfig;
  roles: { id: string; user_id: string; role: string; is_primary: boolean; version: number }[];
  missing_required_roles: string[]; visible_tabs: string[];
  handover: { mode: string; open_releases: number; handed_over_releases: number; latest_status: string | null };
}
export interface AgileBoard {
  effective: MethodologyEffective; items: AgileItem[]; sprints: AgileSprint[];
  releases: AgileRelease[];
  metrics: { total_items: number; done_items: number; blocked_items: number; total_points: number;
    done_points: number; remaining_points: number; avg_cycle_hours: number | null;
    avg_lead_hours: number | null;
    velocity_history: { sprint_id: string; name: string; velocity_points: number | null }[] };
  wip_violations: { column: string; wip_limit: number; wip_count: number }[];
  burndown: { day: string; remaining_points: number; done_points: number }[];
  cfd: { day: string; status: string; events: number }[];
  active_sprint_id: string | null;
}

export const methodologyKeys = {
  settings: ['methodology-settings'] as const,
  effective: (id: string) => ['methodology-effective', id] as const,
  board: (id: string) => ['agile-board', id] as const,
  rollup: ['methodology-rollup'] as const,
};

export function useMethodologySettings() {
  return useQuery({ queryKey: methodologyKeys.settings,
    queryFn: () => api.get<MethodologyConfig>('/settings/methodology') });
}
export function useSaveMethodologySettings() {
  const qc = useQueryClient();
  return useMutation<MethodologyConfig, ApiError, { version: number; reason: string; body: MethodologyConfig }>({
    mutationFn: ({ version, reason, body }) =>
      api.put('/settings/methodology', { version, body: { ...body, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: methodologyKeys.settings }),
  });
}
export function useAgileBoard(projectId: string) {
  return useQuery({ queryKey: methodologyKeys.board(projectId),
    queryFn: () => api.get<AgileBoard>(`/projects/${projectId}/agile/board`) });
}
export function useMethodologyRollup() {
  return useQuery({ queryKey: methodologyKeys.rollup,
    queryFn: () => api.get<{ by_methodology: Record<string, unknown>[] }>('/methodology/portfolio-rollup') });
}
