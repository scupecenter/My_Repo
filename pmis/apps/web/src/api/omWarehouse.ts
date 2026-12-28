import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** 999729 (O&M 5/8): PM/CM/EM dispatch + SLA, spare parts in Warehouse, reconciliation, BOM, reorder. */
export interface OmDispatchRow {
  id: string; entity_id: string; site_id: string | null; site_code: string | null; wo_no: string | null; title: string | null;
  status: string | null; priority: string | null; fault_category: string | null; contract_ref: string | null;
  dispatch_team_ref: string | null; kind: 'PM' | 'CM' | 'EM' | null; state: string;
  response_due_at: string | null; restore_due_at: string | null;
  response_breached: boolean; restore_breached: boolean; dispatched: boolean;
  ticket_id?: string | null; ticket_status?: string | null;
}
export interface OmSparePart {
  item_id: string; item_code: string; item_name: string; uom: string | null; serial_tracked: boolean;
  spare_category: string | null; min_qty: number | null; max_qty: number | null;
  reorder_level: number | null; available: number; effective: number;
  below_min: boolean; needs_reorder: boolean; suggested_qty: number; contracts: string[]; sites: number; serials: number; lots: number;
}
export interface OmReconciliationRow {
  item_id: string; item_code: string; item_name: string; contractual: number; received: number;
  issued: number; returned: number; installed: number; consumed: number; damaged: number; surplus: number;
  remaining_on_site: number; remaining_contractual: number; flags: string[];
}
export interface OmBom {
  id: string; code: string; name_en: string; name_ar: string | null; contract_ref: string | null;
  om_kind: string | null; covered: boolean;
  lines: { id: string; item_code: string; qty_per: number; scrap_pct: number; mandatory: boolean }[];
  requirements: { item_id: string; required_qty: number; available: number; short: number; mandatory: boolean }[];
}
export const useOmDispatchBoard = (kind: string) => useQuery({
  queryKey: ['om-dispatch', kind],
  queryFn: () => api.get<{ items: OmDispatchRow[]; counts: Record<string, number> }>('/warehouse/om/dispatch-board', { query: kind ? { om_kind: kind } : {} }),
});
export const useOmSpareParts = () => useQuery({
  queryKey: ['om-spare-parts'],
  queryFn: () => api.get<{ items: OmSparePart[]; counts: Record<string, number> }>('/warehouse/om/spare-parts'),
});
export const useOmReconciliation = () => useQuery({
  queryKey: ['om-reconciliation'],
  queryFn: () => api.get<{ items: OmReconciliationRow[]; counts: Record<string, number> }>('/warehouse/om/material-reconciliation'),
});
export const useOmBoms = () => useQuery({
  queryKey: ['om-boms'],
  queryFn: () => api.get<{ items: OmBom[] }>('/warehouse/om/boms'),
});

export const useOmDeleteBom = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/warehouse/om/boms/${id}`, { body: { reason: 'deleted from O&M warehouse board' } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['om-boms'] }); },
  });
};
export const useOmDeleteSparePart = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => api.del(`/warehouse/om/spare-parts/${itemId}`, { body: { reason: 'spare policy removed from O&M warehouse board' } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['om-spare-parts'] }); },
  });
};

export const useOmDispatch = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api.post(`/warehouse/om/work-orders/${id}/dispatch`, { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['om-dispatch'] }); },
  });
};
export const useOmMaterials = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ entityId, kind, body }: { entityId: string; kind: 'issue' | 'return'; body: Record<string, unknown> }) =>
      api.post(`/warehouse/om/work-orders/${entityId}/materials/${kind}`, { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['om-spare-parts'] }); },
  });
};
export const useOmSaveBom = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post('/warehouse/om/boms', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['om-boms'] }); },
  });
};
export const useOmSetSpare = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, body }: { itemId: string; body: Record<string, unknown> }) =>
      api.put(`/warehouse/om/spare-parts/${itemId}`, { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['om-spare-parts'] }); },
  });
};
