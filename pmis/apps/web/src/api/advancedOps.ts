import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** GAP2-06..09 (migration 9120): advanced operations switches, all off by default. */
export interface AdvancedOpsArea { enabled: boolean; [key: string]: unknown }
export interface AdvancedOpsSettings {
  config: {
    approval_quorum: AdvancedOpsArea;
    vendor_sla: AdvancedOpsArea;
    document_review: AdvancedOpsArea;
    incident_investigation: AdvancedOpsArea;
  };
  version: number;
  can_edit: boolean;
  updated_at: string | null;
}

export const useAdvancedOps = () => useQuery({
  queryKey: ['advanced-ops'], retry: false,
  queryFn: () => api.get<AdvancedOpsSettings>('/settings/advanced-ops'),
});

export function useSaveAdvancedOps() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { config: AdvancedOpsSettings['config']; reason: string; version: number }) =>
      api.put<AdvancedOpsSettings>('/settings/advanced-ops', {
        body: { config: input.config, reason: input.reason }, version: input.version,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['advanced-ops'] }),
  });
}

/** GAP2-09 (migration 8930): one incident investigation with its CAPA actions. */
export type InvestigationMethod = 'five_whys' | 'fishbone' | 'fault_tree' | 'timeline';
export type InvestigationStatus = 'open' | 'investigating' | 'capa_pending' | 'ready_to_close' | 'closed';
export type CapaStatus = 'open' | 'in_progress' | 'done' | 'verified' | 'cancelled';
export interface CapaAction {
  id: string;
  investigation_id: string;
  kind: 'corrective' | 'preventive';
  action_en: string;
  action_ar: string | null;
  owner_id: string | null;
  due_date: string | null;
  status: CapaStatus;
  effectiveness_check: string | null;
  verified_by: string | null;
  verified_at: string | null;
  created_at: string;
  owner_name?: string | null;
}
export interface IncidentInvestigation {
  id: string;
  incident_entity_id: string;
  site_id: string | null;
  region_id: number | null;
  method: InvestigationMethod;
  status: InvestigationStatus;
  lead_id: string | null;
  root_cause_category: string | null;
  root_cause: string | null;
  contributing_factors: unknown[];
  timeline: unknown[];
  due_date: string | null;
  closed_at: string | null;
  closed_by: string | null;
  closure_verified_by: string | null;
  created_at: string;
  updated_at: string;
  lead_name?: string | null;
}
export interface IncidentInvestigationRead { investigation: IncidentInvestigation | null; capa: CapaAction[] }
export interface SafetyIndicators {
  from: string | null;
  to: string | null;
  incidents: number;
  by_severity: Record<string, number>;
  investigations_open: number;
  investigations_overdue: number;
  investigations_closed: number;
  capa_open: number;
  capa_overdue: number;
  capa_verified: number;
  avg_days_to_close: number | null;
  repeat_root_causes: { category: string; count: number }[];
}

const invKey = (entityId: string) => ['incident-investigation', entityId] as const;

export const useIncidentInvestigation = (incidentEntityId: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: invKey(incidentEntityId ?? ''), retry: false, enabled: enabled && !!incidentEntityId,
    queryFn: () => api.get<IncidentInvestigationRead | null>(`/incident-investigations/${incidentEntityId}`),
  });

export interface SaveInvestigationInput {
  incident_entity_id: string;
  method?: InvestigationMethod;
  status?: Exclude<InvestigationStatus, 'closed'>;
  lead_id?: string | null;
  root_cause_category?: string | null;
  root_cause?: string | null;
  contributing_factors?: unknown[];
  timeline?: unknown[];
  due_date?: string | null;
  reason?: string;
}
export interface SaveCapaInput {
  id?: string;
  investigation_id: string;
  kind: 'corrective' | 'preventive';
  action_en: string;
  action_ar?: string | null;
  owner_id?: string | null;
  due_date?: string | null;
  status?: CapaStatus;
  effectiveness_check?: string | null;
  reason?: string;
}

export function useSaveIncidentInvestigation(entityId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveInvestigationInput) =>
      api.post<IncidentInvestigation>('/incident-investigations', { body: input }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: invKey(entityId) });
      qc.invalidateQueries({ queryKey: ['incident-indicators'] });
    },
  });
}
export function useSaveIncidentCapa(entityId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveCapaInput) =>
      api.post<CapaAction>('/incident-investigations/capa', { body: input }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: invKey(entityId) });
      qc.invalidateQueries({ queryKey: ['incident-indicators'] });
    },
  });
}
export function useCloseIncidentInvestigation(entityId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { investigation_id: string; reason?: string }) =>
      api.post<IncidentInvestigation>('/incident-investigations/close', { body: input }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: invKey(entityId) });
      qc.invalidateQueries({ queryKey: ['incident-indicators'] });
    },
  });
}
export const useIncidentIndicators = (from: string, to: string, enabled: boolean) =>
  useQuery({
    queryKey: ['incident-indicators', from, to], retry: false, enabled,
    queryFn: () => api.get<SafetyIndicators>('/incident-investigations/indicators', {
      query: { from: from || undefined, to: to || undefined },
    }),
  });
