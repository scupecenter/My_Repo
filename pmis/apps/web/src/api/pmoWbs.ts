import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** PMO-06 (migration 9648, contract 0.15.9648): the hierarchical WBS with what-if and resource-levelled scheduling. */
type S = components['schemas'];
export type PmoWbsTree = S['PmoWbsTree'];
export type PmoWbsNode = S['PmoWbsNode'];
export type PmoWbsDependency = S['PmoWbsDependency'];
export type PmoWbsCpm = S['PmoWbsCpm'];
export type PmoWbsSimulateResult = S['PmoWbsSimulateResult'];
export type PmoWbsLevel = S['PmoWbsLevel'];
export type PmoWbsAdjustment = S['PmoWbsAdjustment'];
export type PmoWbsNodeWrite = S['PmoWbsNodeWrite'];
export type PmoWbsDependencyWrite = S['PmoWbsDependencyWrite'];

export const usePmoWbsTree = (siteId: string) =>
  useQuery({ queryKey: ['pmo-wbs-tree', siteId], enabled: !!siteId, queryFn: () => api.get<PmoWbsTree>(`/pmo-wbs/${siteId}/wbs`) });

export const usePmoWbsCpm = (siteId: string, baselineVersion?: string) =>
  useQuery({
    queryKey: ['pmo-wbs-cpm', siteId, baselineVersion ?? ''],
    enabled: !!siteId,
    queryFn: () => api.get<PmoWbsCpm>(`/pmo-wbs/${siteId}/cpm`, { query: { baseline_version: baselineVersion || undefined } }),
  });

function useRefresh(siteId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['pmo-wbs-tree', siteId] });
    void qc.invalidateQueries({ queryKey: ['pmo-wbs-cpm', siteId] });
  };
}

export function useSavePmoWbsNode(siteId: string) {
  const refresh = useRefresh(siteId);
  return useMutation<{ id: string; version: number; level: number }, ApiError, { id?: string; body: PmoWbsNodeWrite }>({
    mutationFn: ({ id, body }) => (id ? api.put(`/pmo-wbs/${siteId}/wbs/nodes/${id}`, { body }) : api.post(`/pmo-wbs/${siteId}/wbs/nodes`, { body })),
    onSettled: refresh,
  });
}

export function useHidePmoWbsNode(siteId: string) {
  const refresh = useRefresh(siteId);
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/pmo-wbs/${siteId}/wbs/nodes/${id}`),
    onSettled: refresh,
  });
}

export function useSavePmoWbsDependency(siteId: string) {
  const refresh = useRefresh(siteId);
  return useMutation<{ id: string; version: number }, ApiError, PmoWbsDependencyWrite>({
    mutationFn: (body) => api.post(`/pmo-wbs/${siteId}/wbs/dependencies`, { body }),
    onSettled: refresh,
  });
}

export function useHidePmoWbsDependency(siteId: string) {
  const refresh = useRefresh(siteId);
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/pmo-wbs/${siteId}/wbs/dependencies/${id}`),
    onSettled: refresh,
  });
}

export function usePmoWbsSimulate(siteId: string) {
  return useMutation<PmoWbsSimulateResult, ApiError, { baseline_version_id?: string | null; scenario_id?: string | null; adjustments: PmoWbsAdjustment[] }>({
    mutationFn: (body) => api.post<PmoWbsSimulateResult>(`/pmo-wbs/${siteId}/simulate`, { body }),
  });
}

export function usePmoWbsLevel(siteId: string) {
  return useMutation<PmoWbsLevel, ApiError, { baseline_version_id?: string | null; horizon_weeks?: number }>({
    mutationFn: (body) => api.post<PmoWbsLevel>(`/pmo-wbs/${siteId}/level`, { body }),
  });
}

// --- WBS structures (9921): dictionary, coding, OBS/CBS/RBS/WPS, control accounts, RACI, one workflow definition ---
export interface WbsWorkflowEntry { code: string; name_en: string; name_ar?: string | null; order: number }
export interface WbsStructuresSettings {
  enabled: boolean;
  coding: { separator: string; pad: number; auto_code: boolean; max_depth: number };
  workflow: { sequence: WbsWorkflowEntry[]; phases: WbsWorkflowEntry[]; gates: WbsWorkflowEntry[]; milestones: WbsWorkflowEntry[]; tasks: WbsWorkflowEntry[] };
  require_dictionary: boolean; require_owner: boolean; require_raci_accountable: boolean; require_control_account: boolean;
  notify: { owner: boolean; raci: boolean; cam: boolean };
  structure_kinds: string[];
}
export interface WbsStructuresSettingsState { settings: WbsStructuresSettings; version: number | null; updated_at: string | null }
export interface WbsStructureNode { id: string; structure_kind: string; parent_id: string | null; code: string; name_en: string; name_ar: string | null; owner_id: string | null; version: number }
export interface WbsControlAccount { id: string; code: string; name_en: string; name_ar: string | null; wbs_node_id: string | null; obs_code: string | null; cbs_code: string | null; cam_id: string | null; budget_amount: string | number; budget_currency: string | null; earned_value_method: string; status: string; version: number }
export interface WbsStructures { site_id: string; settings: WbsStructuresSettings; structures: WbsStructureNode[]; control_accounts: WbsControlAccount[] }
export interface WbsDictionaryEntry {
  id: string; parent_id: string | null; code: string; name: string; name_ar: string | null; node_kind: string;
  dictionary_description: string | null; dictionary_includes: string | null; dictionary_excludes: string | null;
  acceptance_criteria: string | null; owner_id: string | null; obs_code: string | null; cbs_code: string | null;
  rbs_code: string | null; wps_code: string | null; control_account_code: string | null; workflow_step_code: string | null;
  phase_code: string | null; gate_code: string | null; milestone_code: string | null; task_ref: string | null;
  budget_amount: string | number | null; budget_currency: string | null;
  raci: { user_id: string; role: string }[];
}
export interface WbsDictionary { site_id: string; settings: WbsStructuresSettings; dictionary: WbsDictionaryEntry[] }

export const useWbsStructuresSettings = (siteId: string) =>
  useQuery({ queryKey: ['pmo-wbs-structures-settings', siteId], enabled: !!siteId, retry: false,
    queryFn: () => api.get<WbsStructuresSettingsState>(`/pmo-wbs/${siteId}/structures/settings`) });
export const useWbsStructures = (siteId: string, enabled: boolean) =>
  useQuery({ queryKey: ['pmo-wbs-structures', siteId], enabled: !!siteId && enabled, retry: false,
    queryFn: () => api.get<WbsStructures>(`/pmo-wbs/${siteId}/structures`) });
export const useWbsDictionary = (siteId: string, enabled: boolean) =>
  useQuery({ queryKey: ['pmo-wbs-dictionary', siteId], enabled: !!siteId && enabled, retry: false,
    queryFn: () => api.get<WbsDictionary>(`/pmo-wbs/${siteId}/dictionary`) });

function useStructuresRefresh(siteId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['pmo-wbs-structures-settings', siteId] });
    void qc.invalidateQueries({ queryKey: ['pmo-wbs-structures', siteId] });
    void qc.invalidateQueries({ queryKey: ['pmo-wbs-dictionary', siteId] });
  };
}
export function useSaveWbsStructuresSettings(siteId: string) {
  const refresh = useStructuresRefresh(siteId);
  return useMutation<WbsStructuresSettingsState, ApiError, { settings: WbsStructuresSettings; reason: string; version?: number }>({
    mutationFn: (body) => api.put(`/pmo-wbs/${siteId}/structures/settings`, { body }), onSettled: refresh });
}
export function useSaveWbsStructureNode(siteId: string) {
  const refresh = useStructuresRefresh(siteId);
  return useMutation<{ id: string; version: number }, ApiError, { node: Record<string, unknown>; reason: string }>({
    mutationFn: (body) => api.post(`/pmo-wbs/${siteId}/structures/nodes`, { body }), onSettled: refresh });
}
export function useSaveWbsNodeStructure(siteId: string) {
  const refresh = useStructuresRefresh(siteId);
  return useMutation<{ id: string; version: number }, ApiError, { nodeId: string; structure: Record<string, unknown>; reason: string }>({
    mutationFn: ({ nodeId, structure, reason }) => api.put(`/pmo-wbs/${siteId}/wbs/nodes/${nodeId}/structure`, { body: { structure, reason } }),
    onSettled: refresh });
}
export function useSaveWbsControlAccount(siteId: string) {
  const refresh = useStructuresRefresh(siteId);
  return useMutation<{ id: string; version: number }, ApiError, { account: Record<string, unknown>; reason: string }>({
    mutationFn: (body) => api.post(`/pmo-wbs/${siteId}/control-accounts`, { body }), onSettled: refresh });
}
