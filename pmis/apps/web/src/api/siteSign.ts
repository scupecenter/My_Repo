import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** ISDP-04 (migration 12226, contract 0.15.12226): Site Sign - the signed site receipt (POD) of a DN. */
export interface SiteSignConfig {
  enabled: boolean; geofence_radius_m: number; require_signature: boolean; require_photo: boolean; require_gps: boolean;
  allow_partial: boolean; allow_over_receipt: boolean; notify_discrepancy: boolean; notify_outside_geofence: boolean;
  packaging_required: boolean; boq_check: boolean; auto_claim: boolean; notify_claim: boolean; claim_due_days: number;
}
export interface SiteSignSetting extends SiteSignConfig { version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null }
export type SiteSignStatus = 'signed' | 'partial' | 'discrepancy';
export interface SiteSignRow {
  id: string; pod_no: string; movement_id: string; site_id: string; site_code: string; dn_no: string | null;
  status: SiteSignStatus; signer_name: string; signed_at: string; geofence_result: 'inside' | 'outside' | 'no_gps';
  distance_m: number | null; packaging_condition: string | null; contract_ref: string | null;
  project_ref: string | null; work_order_ref: string | null; photo_count: number;
  shipment_ref?: string | null; task_ref?: string | null; boq_status?: string; open_claims?: number;
}
export interface SiteSignDnLine { item_id: string; item_code: string; item_name: string; expected_qty: number; serials: string[]; boq_contract_qty?: number | null; boq_received_before?: number }
export interface SiteSignClaim { id: string; claim_no: string; receipt_id: string; kind: string; status: string; qty_claimed: number; description: string; due_at: string | null; auto_opened: boolean; pod_no?: string; dn_no?: string | null; site_code?: string }
export interface SiteSignDn {
  movement_id: string; record_type: string; status: string; site_id: string; site_code: string; dn_no: string | null;
  procurement_order_id: string | null; lines: SiteSignDnLine[];
  receipts: { id: string; pod_no: string; status: SiteSignStatus; signer_name: string; signed_at: string; geofence_result: string }[];
}
export interface SiteSignCreate {
  movement_id: string; signer_name: string; signer_role?: string; signature_hash?: string; signed_at?: string;
  gps_lat?: number; gps_lon?: number; packaging_condition?: string; packaging_note?: string; vehicle?: string; driver?: string;
  contract_ref?: string; project_ref?: string; work_order_ref?: string;
  shipment_ref?: string; task_ref?: string; return_movement_id?: string;
  photos?: { name: string; hash?: string }[]; note?: string; client_op_id: string; offline_captured?: boolean;
  lines: { item_id?: string; barcode?: string; received_qty: number; damaged_qty?: number; serials?: string[]; condition?: string }[];
}
export interface SiteSignSummary { pending_dns: number; signed_today: number; partial: number; discrepancy: number; outside_geofence: number; no_gps: number; open_claims: number; boq_over: number }

export const useSiteSignConfig = () => useQuery({ queryKey: ['site-sign-config'], retry: false, staleTime: 60_000, queryFn: () => api.get<SiteSignConfig>('/warehouse/site-sign/settings') });
export const useSiteSignSetting = () => useQuery({ queryKey: ['site-sign-setting'], retry: false, queryFn: () => api.get<SiteSignSetting>('/settings/warehouse-site-sign') });
export const useSaveSiteSignSetting = () => {
  const qc = useQueryClient();
  return useMutation<SiteSignSetting, ApiError, { version: number; reason: string } & Partial<SiteSignConfig>>({
    mutationFn: ({ version, ...body }) => api.put('/settings/warehouse-site-sign', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['site-sign-setting'] }); void qc.invalidateQueries({ queryKey: ['site-sign-config'] }); },
  });
};
export const useSiteSignList = (status: string) => useQuery({ queryKey: ['site-sign', status], queryFn: () => api.get<{ items: SiteSignRow[] }>('/warehouse/site-sign', { query: status ? { status } : {} }) });
export const useSiteSignSummary = () => useQuery({ queryKey: ['site-sign-summary'], queryFn: () => api.get<SiteSignSummary>('/warehouse/site-sign/summary') });
export const fetchSiteSignDn = (movementId: string) => api.get<SiteSignDn>(`/warehouse/site-sign/dn/${movementId}`);
export const postSiteSign = (body: SiteSignCreate) => api.post<SiteSignRow & { lines: unknown[] }>('/warehouse/site-sign', { body });
export const useCreateSiteSign = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, SiteSignCreate>({
    mutationFn: postSiteSign,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['site-sign'] }); void qc.invalidateQueries({ queryKey: ['site-sign-summary'] }); },
  });
};
export const useSiteSignClaims = (status = '') => useQuery({ queryKey: ['site-sign-claims', status], queryFn: () => api.get<{ items: SiteSignClaim[] }>('/warehouse/site-sign/claims', { query: status ? { status } : {} }) });
export const postSiteSignClaim = (body: { receipt_id: string; kind?: string; qty_claimed?: number; description: string; client_op_id?: string }) =>
  api.post<SiteSignClaim>('/warehouse/site-sign/claims', { body });
export const postSiteSignClaimStatus = (id: string, body: { status: string; note?: string; version?: number }) =>
  api.post<SiteSignClaim>(`/warehouse/site-sign/claims/${id}/status`, { body });
export const askSiteSignDraft = (text: string) =>
  api.post<{ intent: string; dn_no: string | null; signer_name: string | null; packaging_condition: string | null; needs: string[] }>('/warehouse/site-sign/ask-draft', { body: { text } });

/** Offline queue (mobile field use): a signing captured without network waits here with its client_op_id; the server returns the
 * same POD if it is sent twice, so syncing is always safe. */
const QUEUE_KEY = 'site-sign-queue';
export const queuedSignings = (): SiteSignCreate[] => {
  try { const v = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as unknown; return Array.isArray(v) ? (v as SiteSignCreate[]) : []; } catch { return []; }
};
export const queueSigning = (body: SiteSignCreate) => localStorage.setItem(QUEUE_KEY, JSON.stringify([...queuedSignings(), body]));
export async function syncQueuedSignings(): Promise<number> {
  const q = queuedSignings(); let sent = 0;
  for (const body of q) {
    try { await postSiteSign({ ...body, offline_captured: true }); sent += 1; }
    catch { break; }
  }
  localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(sent)));
  return sent;
}
export const newClientOpId = () => `ss-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
