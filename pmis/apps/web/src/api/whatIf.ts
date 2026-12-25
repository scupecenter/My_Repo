import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Saved What-If scenarios for the site Gantt (item 80, migration 9700). */
interface WhatIfAdjustment {
  stage_code: string; task_id: string | null; delta_days: number;
  from_planned_start: string | null; from_planned_finish: string | null;
  to_planned_start: string | null; to_planned_finish: string | null;
}
interface WhatIfScenario {
  id: string; site_id: string; project_id: string | null; name: string; description: string | null;
  status: 'draft' | 'simulated' | 'approved' | 'rejected' | 'applied' | 'archived';
  base_finish: string | null; scenario_finish: string | null;
  finish_shift_days: number | null; can_execute: false; version: number;
  change_request_id?: string | null; steering_decision_id?: string | null;
  adjustments: WhatIfAdjustment[];
  events: { event: string; actor_id: string | null; reason: string | null; created_at: string }[];
}
interface WhatIfCompare {
  scenario: WhatIfScenario;
  insights?: {
    can_execute: false;
    citations: { source: string; id: string }[];
    summary: { variance_days: number | null; conflicts: string[];
      conflict_count: number; moved_stages: number; stale_stages: string[] };
    adapters: Record<string, { engine: string; available: boolean; can_execute: false; reason?: string;
      cpm_float?: { available: boolean; critical_stages?: string[]; near_stages?: string[];
        min_total_float_days?: number; float_impact_days?: number | null };
      candidates?: number; bookingConflicts?: number; excessHours?: number;
      displaced?: number; goLiveHitPct?: number;
      cpi?: number | null; spi?: number | null; percent_complete?: number | null;
      estimate_at_completion?: number | null; read_only?: boolean;
      slope_per_week?: number | null; warning?: string;
      forecast?: { week: string; exposure: number }[];
      reservations?: number; conflicts?: number;
      projects_affected?: number; max_finish_shift_days?: number; total_risks?: number }>;
    ai_suggestions: { kind: string; available: boolean; can_execute: false;
      approval_required: true; proposal_only?: boolean; saved?: boolean;
      draft?: string; reason?: string;
      citations: { source: string; id: string }[] }[];
  };
  rows: {
    stage_code: string; name: string;
    current_start: string | null; current_finish: string | null;
    scenario_start: string | null; scenario_finish: string | null;
    delta_days: number; moved: boolean; stale: boolean;
  }[];
}
interface WhatIfCompletion {
  enabled: boolean; save: boolean; compare: boolean; approve: boolean;
  apply: boolean; outbox_events: boolean; require_second_approver: boolean; ai_suggestions: boolean;
  ai_draft_scenario?: boolean; ai_compare_explain?: boolean; ai_conflict_risk?: boolean;
  ai_verification_governance?: boolean; adapters?: boolean;
  change_control?: boolean; steering_decisions?: boolean;
}

export const useWhatIfScenarios = (siteId: string | undefined) => useQuery({
  queryKey: ['what-if-scenarios', siteId], retry: false, enabled: !!siteId,
  queryFn: () => api.get<{ items: WhatIfScenario[] }>(`/sites/${siteId}/what-if/scenarios`),
});

export const useSaveWhatIfScenario = (siteId: string | undefined) => {
  const qc = useQueryClient();
  return useMutation<WhatIfScenario, ApiError, {
    id?: string; name: string; description?: string;
    moves: { stage_code: string; delta_days: number }[]; reason: string;
  }>({
    mutationFn: (body) => api.post(`/sites/${siteId}/what-if/scenarios`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['what-if-scenarios', siteId] }); },
  });
};

export const useWhatIfCompare = (id: string | null) => useQuery({
  queryKey: ['what-if-compare', id], retry: false, enabled: !!id,
  queryFn: () => api.get<WhatIfCompare>(`/sites/what-if/scenarios/${id}/compare`),
});

export const useWhatIfCompareAb = (a: string | null, b: string | null) => useQuery({
  queryKey: ['what-if-compare-ab', a, b], retry: false, enabled: !!a && !!b,
  queryFn: () => api.get<{ can_execute: false;
    delta: { finish_shift_days: number | null; variance_days: number | null;
      conflict_stages: number; moved_stages: number; stale_stages: number } }>(
    `/sites/what-if/scenarios/${a}/compare-ab/${b}`),
});

export const useSimulateWhatIfScenario = (siteId: string | undefined) => {
  const qc = useQueryClient();
  return useMutation<WhatIfCompare & { simulated: true }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/sites/what-if/scenarios/${id}/simulations`, { body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['what-if-scenarios', siteId] }); },
  });
};

export const useDecideWhatIfScenario = (siteId: string | undefined) => {
  const qc = useQueryClient();
  return useMutation<WhatIfScenario, ApiError, { id: string; decision: 'approved' | 'rejected'; reason: string; change_request_id?: string; steering_decision_id?: string }>({
    mutationFn: ({ id, ...body }) =>
      api.post(`/sites/what-if/scenarios/${id}/decide`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['what-if-scenarios', siteId] }); },
  });
};

export const useApplyWhatIfScenario = (siteId: string | undefined) => {
  const qc = useQueryClient();
  return useMutation<WhatIfScenario & { stages_moved: number }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/sites/what-if/scenarios/${id}/apply`, { body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['what-if-scenarios', siteId] }); },
  });
};

export const useWhatIfCompletion = () => useQuery({
  queryKey: ['what-if-completion'], retry: false,
  queryFn: () => api.get<WhatIfCompletion>('/sites/what-if/completion'),
});

export const useSaveWhatIfCompletion = () => {
  const qc = useQueryClient();
  return useMutation<WhatIfCompletion, ApiError, WhatIfCompletion & { reason: string }>({
    mutationFn: (body) => api.put('/sites/what-if/completion', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['what-if-completion'] }); },
  });
};
