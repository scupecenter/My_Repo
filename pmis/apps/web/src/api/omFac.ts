import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** O&M FAC/costs (999737, PR7): FAC, retention, warranty routing, CAPEX/OPEX. */
export interface OmFac {
  id: string; project_id: string; site_id: string | null;
  contractor_record_id: string; custody_holder_id: string;
  status: 'draft' | 'issued' | 'rejected'; dlp_end: string | null;
  retention_total: number; currency: string; issued_at: string | null;
  ai_can_execute: false; version: number;
}
export interface OmRetentionRelease {
  id: string; fac_id: string; project_id: string; amount: number; currency: string;
  po_ref: string | null; ipc_no: string | null;
  status: 'requested' | 'approved' | 'released' | 'rejected';
  ai_can_execute: false; version: number;
}
export interface OmCostLine {
  id: string; project_id: string; fault_id: string | null;
  cost_class: 'CAPEX' | 'OPEX'; description: string; amount: number; currency: string;
  material_ref: string | null; qty_issued: number; qty_returned: number;
  qty_consumed: number; unit_cost: number; variance_qty: number; variance_value: number;
  status: 'open' | 'reconciled' | 'closed'; ai_can_execute: false; version: number;
}
export interface OmCostSummary {
  project_id: string; capex_total: number; opex_total: number;
  open_variance_value: number; retention_released: number; ai_can_execute: false;
}

export interface OmFacSettings {
  version: number; enabled: boolean; retention_release_pct: number; require_dlp_end: boolean;
  require_zero_critical_snags: boolean; auto_route_dlp_fault_to_contractor: boolean;
  default_retention_pct: number;
  cost_class_rules: { warranty: 'CAPEX' | 'OPEX'; post_warranty: 'CAPEX' | 'OPEX'; capital_replacement: 'CAPEX' | 'OPEX' };
  material_variance_tolerance_qty: number; ai: { can_execute: false };
  updated_at?: string | null; updated_by?: string | null;
}
export function useOmFacSettings() {
  return useQuery({ queryKey: ['om-fac-settings'], queryFn: () => api.get<OmFacSettings>('/settings/om-fac') });
}
export function useSaveOmFacSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ version, ...body }: Omit<OmFacSettings, 'updated_at' | 'updated_by'> & { reason: string }) =>
      api.put<OmFacSettings>('/settings/om-fac', { body, version }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-fac-settings'] }),
  });
}

export function useOmCostSummary(projectId: string | null) {
  return useQuery({
    queryKey: ['om-cost-summary', projectId],
    enabled: !!projectId,
    queryFn: () => api.get<OmCostSummary>('/om/cost-summary', {
      query: { project_id: projectId ?? '' },
    }),
  });
}

export function useOmFacCreate() {
  return useMutation({
    mutationFn: (input: {
      project_id: string; site_id?: string | null; contractor_record_id: string;
      custody_holder_id: string; dlp_end?: string | null; retention_total?: number;
      currency?: string;
    }) => api.post<OmFac>('/om/fac', { body: input }),
  });
}

export function useOmFacIssue() {
  return useMutation({
    mutationFn: (input: { id: string; waiver_reason?: string | null }) =>
      api.patch<OmFac>(`/om/fac/${input.id}`, { body: { waiver_reason: input.waiver_reason ?? null } }),
  });
}

export function useOmRetentionRequest() {
  return useMutation({
    mutationFn: (input: { fac_id: string; amount: number; po_ref?: string | null; ipc_no?: string | null }) =>
      api.post<OmRetentionRelease>('/om/retention-releases', { body: input }),
  });
}

export function useOmRetentionDecide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; action: 'approve' | 'release' | 'reject' }) =>
      api.patch<OmRetentionRelease>(`/om/retention-releases/${input.id}`, { body: { action: input.action } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-cost-summary'] }),
  });
}

export function useOmWarrantyRoute() {
  return useMutation({
    mutationFn: (faultId: string) => api.post<{
      route: 'warranty_contractor' | 'om_operations'; fault_id: string;
      corrective_work_order_id?: string; ai_can_execute: false;
    }>(`/om/faults/${faultId}/routing`, { body: {} }),
  });
}

export function useOmCostLineCreate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      project_id: string; fault_id?: string | null; contractor_record_id?: string | null;
      custody_holder_id: string; cost_class: 'CAPEX' | 'OPEX'; description: string;
      amount?: number; currency?: string; material_ref?: string | null;
      qty_issued?: number; qty_returned?: number; qty_consumed?: number; unit_cost?: number;
    }) => api.post<OmCostLine>('/om/cost-lines', { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-cost-summary'] }),
  });
}

export function useOmCostLineClose() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; variance_reason?: string | null }) =>
      api.patch<OmCostLine>(`/om/cost-lines/${input.id}`, {
        body: { variance_reason: input.variance_reason ?? null },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-cost-summary'] }),
  });
}
