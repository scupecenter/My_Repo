import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** O&M/ALM PR3 (999722): PAC/DLP/FAC batch handover; off by default, doors decide. */
export type HandoverTrigger = 'PAC' | 'HOTO' | 'FAC' | 'LEGACY_HOTO_BACKFILL';
export type HandoverScope = 'CW' | 'TE';
export type ItemDecision = 'ACCEPT' | 'ACCEPT_WITH_SNAGS' | 'REJECT';

interface OmHandoverView {
  enabled: boolean; dlp_alert_days: number[]; dlp_months: number; hypercare_days: number;
  readiness_threshold: number;
  require_go_no_go: boolean; require_dossier: boolean;
  create_assets: boolean; create_pm_plans: boolean;
}
export interface OmPmTemplate {
  id: string; asset_type: string; title: string; interval_days: number;
  priority: string; skills: string[]; checklist: unknown[]; active: boolean;
}
export interface OmHandoverSettings extends OmHandoverView {
  version: number; updated_at: string | null;
  updated_by: { id: string; display_name: string } | null;
}
export interface HandoverItem {
  id: string; entity_type: string; entity_id: string; entity_ref: string; name: string;
  scope: HandoverScope; decision: 'PENDING' | ItemDecision; decision_reason: string | null;
  snag_refs: string[]; custody_status: 'RETAINED' | 'TRANSFERRED';
}
interface HandoverBatch {
  id: string; project_id: string; site_id: string; code: string; title: string;
  trigger_type: HandoverTrigger; scope: HandoverScope;
  status: 'OPEN' | 'DECIDED' | 'CLOSED' | 'CANCELLED';
  outcome: 'FULL_HANDOVER' | 'PARTIAL_HANDOVER' | 'NO_HANDOVER' | null;
  verification_status: 'VERIFIED' | 'LEGACY_UNVERIFIED';
  contract_owner: string; operational_custodian: string;
  pac_date: string | null; dlp_start: string | null; dlp_end: string | null; fac_date: string | null;
  counts: { total: number; pending: number; accept: number; accept_with_snags: number; reject: number; transferred: number };
  items?: HandoverItem[];
  dossiers?: { id: string; version: number; dossier_hash: string; signed_by: string | null; frozen_at: string }[];
  readiness?: { kind: string; status: string; score_pct: number | null; decision: string | null }[];
  custody_transfers?: { id: string; custody_kind: string; entity_ref: string; from_holder: string; to_holder: string }[];
}

export const useOmHandoverView = () =>
  useQuery({ queryKey: ['om-handover'], queryFn: () => api.get<OmHandoverView>('/om/handover') });
export const useHandoverBatches = () =>
  useQuery({ queryKey: ['om-handover', 'batches'],
    queryFn: () => api.get<{ items: HandoverBatch[] }>('/om/handover/batches') });
export const useHandoverBatch = (id: string | null) =>
  useQuery({ queryKey: ['om-handover', 'batch', id],
    queryFn: () => api.get<HandoverBatch>(`/om/handover/batches/${id}`), enabled: !!id });

function useBatchMutation<TBody>(fn: (body: TBody) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, TBody>({
    mutationFn: fn,
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['om-handover'] }); },
  });
}
export interface CreateBatchBody {
  site_id: string; parent_batch_id?: string | null; code: string; title: string;
  trigger_type: HandoverTrigger; scope: HandoverScope;
  contract_owner: string; operational_custodian: string; dlp_months: number;
  readiness_record_id: string;
}
export const useCreateHandoverBatch = () =>
  useBatchMutation<CreateBatchBody>((body) => api.post('/om/handover/batches', { body }));
export const useAddHandoverItems = (batchId: string) =>
  useBatchMutation<{ items: { item_kind?: 'site' | 'spare'; entity_type?: string; entity_id?: string; entity_ref?: string; name?: string; scope?: HandoverScope; spare_ref?: string; quantity?: number; contract_id?: string; retention_hold_amount?: number }[] }>(
    (body) => api.post(`/om/handover/batches/${batchId}/items`, { body }));
export const decideHandoverItem = (itemId: string, decision: ItemDecision, reason: string,
  snag_refs: string[] = [], om_signoff?: { name: string; date: string } | null) =>
  api.post<HandoverItem>(`/om/handover/items/${itemId}/decide`,
    { body: { decision, reason, snag_refs, om_signoff: om_signoff ?? null } });
export const freezeHandoverDossier = (
  batchId: string, manifest: { label: string; url: string; sha256?: string; kind?: string; version?: string; signed_by?: string; content_base64?: string }[], signed_by?: string | null,
) => api.post(`/om/handover/batches/${batchId}/dossier`, { body: { manifest, signed_by: signed_by ?? null } });
export const saveHandoverReadiness = (batchId: string, body: Record<string, unknown>) =>
  api.post(`/om/handover/batches/${batchId}/readiness`, { body });
export const finalizeHandoverBatch = (batchId: string, reason: string, effective_date?: string | null) =>
  api.post<HandoverBatch>(`/om/handover/batches/${batchId}/finalize`, { body: { reason, effective_date: effective_date ?? null } });
export const useOmPmTemplates = () =>
  useQuery({ queryKey: ['om-handover', 'pm-templates'],
    queryFn: () => api.get<{ items: OmPmTemplate[] }>('/om/handover/pm-templates') });
export const saveOmPmTemplate = (body: Partial<OmPmTemplate>) =>
  api.post<OmPmTemplate>('/om/handover/pm-templates', { body });
export const deleteOmPmTemplate = (id: string) =>
  api.del(`/om/handover/pm-templates/${id}`);
export const applyHandoverAssets = (batchId: string) =>
  api.post(`/om/handover/batches/${batchId}/handover-assets`, { body: {} });
export const useOmHandoverSettings = () =>
  useQuery({ queryKey: ['settings', 'om-handover'], queryFn: () => api.get<OmHandoverSettings>('/settings/om-handover') });
export const useSaveOmHandoverSettings = () => {
  const qc = useQueryClient();
  return useMutation<OmHandoverSettings, ApiError, { version: number; reason: string } & OmHandoverView>({
    mutationFn: ({ version, ...body }) => api.put('/settings/om-handover', { body, version }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['settings', 'om-handover'] });
      void qc.invalidateQueries({ queryKey: ['om-handover'] });
    },
  });
};
