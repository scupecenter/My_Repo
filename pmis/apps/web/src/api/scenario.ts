import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** Contract 0.12.0 (P1, migration 0052): scenario applicability, scope exceptions, the gate history, scenario rules and the SLA sheet columns. */
type S = components['schemas'];
export type SiteApplicability = S['SiteApplicability'];
export type ApplicabilityApplyResult = S['ApplicabilityApplyResult'];
export type GateEvent = S['GateEvent'];
export type ScenarioRule = S['ScenarioRule'];
export type ScenarioRuleList = S['ScenarioRuleList'];
export type SlaMasterColumn = S['SlaMasterColumn'];
export type SlaE2eBound = S['SlaE2eBound'];
export type SlaE2eBounds = S['SlaE2eBounds'];
export type SlaE2eSite = S['SlaE2eSite'];

export const useSiteApplicability = (siteId: string, on = true) =>
  useQuery({ queryKey: ['site-applicability', siteId], enabled: on && !!siteId, queryFn: () => api.get<SiteApplicability>(`/sites/${siteId}/applicability`) });

export const useGateEvents = (siteId: string, on = true) =>
  useQuery({ queryKey: ['site-gate-events', siteId], enabled: on && !!siteId, queryFn: () => api.get<{ items: GateEvent[] }>(`/sites/${siteId}/gate-events`).then((r) => r.items) });

function useRefresh(siteId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['site-applicability', siteId] });
    void qc.invalidateQueries({ queryKey: ['site-gate-events', siteId] });
    void qc.invalidateQueries({ queryKey: ['site', siteId] });
    void qc.invalidateQueries({ queryKey: ['site-tasks', siteId] });
    void qc.invalidateQueries({ queryKey: ['task'] });
  };
}

export function useApplyApplicability(siteId: string) {
  const refresh = useRefresh(siteId);
  return useMutation<ApplicabilityApplyResult, ApiError, { reason: string }>({
    mutationFn: (body) => api.post(`/sites/${siteId}/applicability/apply`, { body }),
    onSettled: refresh,
  });
}

export function useAddScopeException(siteId: string) {
  const refresh = useRefresh(siteId);
  return useMutation<SiteApplicability, ApiError, { task_code: string; reason: string; change_request_id?: string | null }>({
    mutationFn: (body) => api.post(`/sites/${siteId}/scope-exceptions`, { body }),
    onSettled: refresh,
  });
}

export function useRevokeScopeException(siteId: string) {
  const refresh = useRefresh(siteId);
  return useMutation<SiteApplicability, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/sites/${siteId}/scope-exceptions/${id}/revoke`, { body: { reason } }),
    onSettled: refresh,
  });
}

/** LS-6 (contract 0.15.1093, migration 1093): the workflow scope flags as a Settings-managed list. */
export type ScopeFlag = { code: string; label_en: string; label_ar: string | null; is_system: boolean; expr_cols: string[]; is_active: boolean };
export type ScopeFlags = { flags: ScopeFlag[]; site_columns: string[]; version: number; can_edit: boolean };
export const useScopeFlags = () => useQuery({ queryKey: ['scope-flags'], queryFn: () => api.get<ScopeFlags>('/settings/scope-flags') });
export const useSaveScopeFlags = () => {
  const qc = useQueryClient();
  return useMutation<ScopeFlags, ApiError, { version: number; body: { reason: string; flags: ScopeFlag[] } }>({
    mutationFn: ({ version, body }) => api.put('/settings/scope-flags', { body, version }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['scope-flags'] }); void qc.invalidateQueries({ queryKey: ['scenario-rules'] }); },
  });
};

export const useScenarioRules = () => useQuery({ queryKey: ['scenario-rules'], queryFn: () => api.get<ScenarioRuleList>('/settings/scenario-rules') });
export const useSlaMasterColumns = () =>
  useQuery({ queryKey: ['sla-master-columns'], staleTime: 300_000, queryFn: () => api.get<{ items: SlaMasterColumn[] }>('/settings/sla-master-columns').then((r) => r.items) });

/** D40 (contract 0.15.5080, migration 5080): the three fixed end-to-end CW bounds, and the per-site evaluation. */
export const useSlaE2eBounds = () => useQuery({ queryKey: ['sla-e2e-bounds'], queryFn: () => api.get<SlaE2eBounds>('/settings/sla-e2e-bounds') });
export const useSaveSlaE2eBounds = () => {
  const qc = useQueryClient();
  return useMutation<SlaE2eBounds, ApiError, { version: number; body: { reason: string; items: { sla_code: string; min_working_days: number; max_working_days: number }[] } }>({
    mutationFn: ({ version, body }) => api.put('/settings/sla-e2e-bounds', { body, version }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['sla-e2e-bounds'] }); void qc.invalidateQueries({ queryKey: ['site-sla-e2e'] }); },
  });
};
export const useSiteSlaE2e = (siteId: string, on = true) =>
  useQuery({ queryKey: ['site-sla-e2e', siteId], enabled: on && !!siteId, queryFn: () => api.get<SlaE2eSite>(`/sites/${siteId}/sla-e2e`) });
