import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import { useUiFeaturesSetting } from './uiFeatures';

/**
 * PMO-12 (migration 9636): the contract lifecycle — draft -> award -> active -> amendments -> renewal -> closure.
 * The ui.features contract_lifecycle section (PMO type owned by #3865, read-only in summary) are in the OpenAPI UiFeatures schema and the
 * generated schema.d.ts (contract 0.15.9636); the lifecycle endpoints are typed here instead of through
 * components['schemas'].
 */

export interface ContractLifecycleSettings {
  enabled: boolean;
  expiry_warn_days: number;
  renewal_warn_days: number;
  critical_days: number;
  default_currency: string;
  amendment_approval_levels: number;
  require_reason: boolean;
}

export const CONTRACT_LIFECYCLE_SEED: ContractLifecycleSettings = {
  enabled: true, expiry_warn_days: 30, renewal_warn_days: 45, critical_days: 14,
  default_currency: 'LYD', amendment_approval_levels: 1, require_reason: true,
};

/** The contract lifecycle settings (Settings > Screens > Contract lifecycle), complete. The save goes through the
 *  generic /settings/ui-features endpoint like the Finance hub settings; the section rides in the sections object. */
export function useContractLifecycleSettings(): { lifecycle: ContractLifecycleSettings; version: number } {
  const q = useUiFeaturesSetting();
  const saved = q.data?.sections;
  return {
    lifecycle: { ...CONTRACT_LIFECYCLE_SEED, ...saved?.contract_lifecycle },
    version: q.data?.version ?? 0,
  };
}

export type ContractState = 'draft' | 'awarded' | 'active' | 'suspended' | 'expired' | 'renewal_pending' | 'closed' | 'terminated';
export const CONTRACT_STATES: readonly ContractState[] = ['draft', 'awarded', 'active', 'suspended', 'expired', 'renewal_pending', 'closed', 'terminated'];
type AmendmentType = 'scope' | 'value' | 'time' | 'parties' | 'renewal' | 'other';
type AmendmentStatus = 'draft' | 'approved' | 'rejected' | 'applied';

interface ContractListItem {
  id: string; contract_ref: string; title_en: string; title_ar: string | null; project_label: string | null;
  site_id: string | null; site_code: string | null; site_name: string | null;
  contractor_record_id: string | null; contractor_name: string | null;
  contract_value: number; currency: string; advance_amount: number;
  start_date: string | null; end_date: string | null; state: ContractState; version: number;
  current_amendment_no: number; renewal_due_date: string | null; auto_renewal: boolean;
  days_to_expiry: number | null; days_to_renewal: number | null;
  created_at: string; updated_at: string;
}

interface ContractAmendment {
  id: string; contract_id: string; amendment_no: number; amendment_type: AmendmentType; title: string;
  value_delta: number; new_end_date: string | null; status: AmendmentStatus; effective_date: string | null;
  reason: string | null; created_at: string; updated_at: string;
}

interface ContractEvent {
  id: string; event_type: string; actor_id: string | null; detail: Record<string, unknown>; created_at: string;
}

interface ContractDetail extends Omit<ContractListItem, 'site_code' | 'site_name' | 'contractor_name'> {
  signed_date: string | null; award_date: string | null;
  renewal_notice_days: number | null; renewal_terms: string | null;
  closed_at: string | null; closure_reason: string | null; created_by?: string | null; updated_by?: string | null;
  contractor: { record_id: string; name: string | null; team_name: string | null; contract_ref: string | null } | null;
  site: { id: string; site_code: string; name: string; name_ar: string | null; region_id: number } | null;
  advance: { record_id: string; open_balance: number | null } | null;
  amendments: ContractAmendment[];
  events: ContractEvent[];
}

interface ContractSummary {
  by_state: Record<ContractState, number>;
  totals: { currency: string; total_value: number; n: number }[];
  expiring: number; expired: number; renewal_due: number; total: number; pmo_type: string | null;
}

interface ExpiryItem {
  contract_id: string; contract_ref: string; title_en: string; site_id: string | null; contractor_record_id: string | null;
  state: ContractState; end_date: string | null; renewal_due_date: string | null;
  contract_value: number; currency: string; days_to_expiry: number | null; days_to_renewal: number | null;
  level: 'ok' | 'warning' | 'critical' | 'expired'; renewal_level: 'ok' | 'warning' | 'critical' | 'expired';
}

export interface ContractCreateBody {
  contract_ref: string; title_en: string; title_ar?: string; project_label?: string;
  site_id?: string; contractor_record_id?: string; contract_value?: number; currency?: string;
  advance_amount?: number; advance_record_id?: string; start_date?: string; end_date?: string;
  signed_date?: string; award_date?: string; renewal_due_date?: string; auto_renewal?: boolean;
  renewal_notice_days?: number; renewal_terms?: string;
}


export interface AmendmentBody {
  amendment_type: AmendmentType; title: string; value_delta?: number;
  new_end_date?: string; effective_date?: string; reason?: string;
}

const KEY = ['contract-lifecycle'] as const;

export const useContractLifecycleList = (params: { state?: string; site_id?: string; search?: string; expiring?: boolean; limit?: number; offset?: number } = {}, enabled = true) =>
  useQuery({
    queryKey: [...KEY, 'list', params], enabled, staleTime: 15_000,
    queryFn: () => api.get<{ items: ContractListItem[]; total: number }>('/contract-lifecycle', {
      query: { ...params, expiring: params.expiring ? true : undefined },
    }),
  });

export const useContractLifecycleSummary = (enabled = true) =>
  useQuery({ queryKey: [...KEY, 'summary'], enabled, staleTime: 15_000, queryFn: () => api.get<ContractSummary>('/contract-lifecycle/summary') });

export const useContractLifecycleExpiry = (enabled = true) =>
  useQuery({ queryKey: [...KEY, 'expiry'], enabled, staleTime: 15_000, queryFn: () => api.get<{ items: ExpiryItem[] }>('/contract-lifecycle/expiry') });

export const useContractLifecycleDetail = (id: string | null, enabled = true) =>
  useQuery({
    queryKey: [...KEY, 'detail', id], enabled: enabled && !!id, staleTime: 15_000,
    queryFn: () => api.get<ContractDetail>(`/contract-lifecycle/${id}`),
  });

function useContractMutation<T, V>(fn: (v: V) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation<T, ApiError, V>({
    mutationFn: fn,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: KEY }); },
  });
}

export const useCreateContract = () =>
  useContractMutation<ContractDetail, ContractCreateBody>((b) => api.post('/contract-lifecycle', { body: b }));

export const useTransitionContract = () =>
  useContractMutation<ContractDetail, { id: string; body: { to_state: ContractState; reason?: string; closure_reason?: string } }>(
    ({ id, body }) => api.post(`/contract-lifecycle/${id}/transition`, { body }),
  );

export const useAddAmendment = () =>
  useContractMutation<ContractAmendment, { id: string; body: AmendmentBody }>(
    ({ id, body }) => api.post(`/contract-lifecycle/${id}/amendments`, { body }),
  );

export const useApproveAmendment = () =>
  useContractMutation<ContractAmendment, { id: string; amendmentId: string }>(
    ({ id, amendmentId }) => api.post(`/contract-lifecycle/${id}/amendments/${amendmentId}/approve`, { body: {} }),
  );

export const useRejectAmendment = () =>
  useContractMutation<ContractAmendment, { id: string; amendmentId: string; reason?: string }>(
    ({ id, amendmentId, reason }) => api.post(`/contract-lifecycle/${id}/amendments/${amendmentId}/reject`, { body: { reason } }),
  );

export const useApplyAmendment = () =>
  useContractMutation<ContractDetail, { id: string; amendmentId: string }>(
    ({ id, amendmentId }) => api.post(`/contract-lifecycle/${id}/amendments/${amendmentId}/apply`, { body: {} }),
  );

export const useStartRenewal = () =>
  useContractMutation<ContractDetail, { id: string; reason?: string }>(
    ({ id, reason }) => api.post(`/contract-lifecycle/${id}/renewal/start`, { body: { reason } }),
  );

export const useCompleteRenewal = () =>
  useContractMutation<ContractDetail, { id: string; body: { new_end_date: string; value_delta?: number; reason?: string } }>(
    ({ id, body }) => api.post(`/contract-lifecycle/${id}/renewal/complete`, { body }),
  );

/** Construction pack (migration 9927): delay recovery, claims, EOT notices, HSE and final account.
 *  Settings `construction.pack`, off by default; edited in Settings > Screens > Contract lifecycle. */
export interface ConstructionPackSettings {
  enabled: boolean;
  eot_notice_days: number;
  eot_response_days: number;
  claim_notice_days: number;
  delay_recovery_trigger_days: number;
  hse_ltifr_target: number;
  final_account_days: number;
  require_handover_checklist: boolean;
  notify_admins: boolean;
}

export const CONSTRUCTION_PACK_SEED: ConstructionPackSettings = {
  enabled: false, eot_notice_days: 28, eot_response_days: 42, claim_notice_days: 28,
  delay_recovery_trigger_days: 14, hse_ltifr_target: 1, final_account_days: 90,
  require_handover_checklist: true, notify_admins: true,
};

interface ConstructionPackSettingsState {
  settings: ConstructionPackSettings;
  version: number;
  updated_at?: string | null;
}

export const useConstructionPackSettings = () =>
  useQuery({
    queryKey: ['construction-pack', 'settings'], staleTime: 15_000,
    queryFn: () => api.get<ConstructionPackSettingsState>('/construction/settings'),
  });

export function useSaveConstructionPackSettings() {
  const qc = useQueryClient();
  return useMutation<ConstructionPackSettingsState, ApiError, { settings: ConstructionPackSettings; reason: string; version: number }>({
    mutationFn: (body) => api.put('/construction/settings', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['construction-pack'] }); },
  });
}

/** Site ESG and asset lifecycle (migration 10948): ESG assessments per site and period, and asset
 *  warranty/maintenance. Settings `site.esg_asset`, off by default; edited in Settings > Screens >
 *  Contract lifecycle. Reads are scoped to the caller's regions and project memberships by the API/SQL. */
export interface SiteEsgAssetSettings {
  enabled: boolean;
  diesel_co2e_kg_per_litre: number;
  grid_co2e_kg_per_kwh: number;
  esg_target_score: number;
  warranty_alert_days: number;
  maintenance_alert_days: number;
  notify_admins: boolean;
}

export const SITE_ESG_ASSET_SEED: SiteEsgAssetSettings = {
  enabled: false, diesel_co2e_kg_per_litre: 2.68, grid_co2e_kg_per_kwh: 0.5, esg_target_score: 70,
  warranty_alert_days: 60, maintenance_alert_days: 30, notify_admins: true,
};

interface SiteEsgAssetSettingsState {
  settings: SiteEsgAssetSettings;
  version: number;
  updated_at?: string | null;
}

export const useSiteEsgAssetSettings = () =>
  useQuery({
    queryKey: ['site-esg-asset', 'settings'], staleTime: 15_000,
    queryFn: () => api.get<SiteEsgAssetSettingsState>('/site-esg-asset/settings'),
  });

export function useSaveSiteEsgAssetSettings() {
  const qc = useQueryClient();
  return useMutation<SiteEsgAssetSettingsState, ApiError, { settings: SiteEsgAssetSettings; reason: string; version: number }>({
    mutationFn: (body) => api.put('/site-esg-asset/settings', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['site-esg-asset'] }); },
  });
}

export interface SiteEsgAssessment {
  id: string; code: string; site_ref: string; period: string; title_en: string; title_ar: string | null;
  energy_source: string | null; diesel_litres: number; grid_kwh: number; solar_kwh: number;
  waste_kg: number; recycled_kg: number; water_m3: number; community_incidents: number;
  permit_status: string | null; assessor_id: string | null; status: string; version: number;
}
export interface AssetLifecycleRecord {
  id: string; code: string; asset_ref: string; site_ref: string | null; asset_kind: string | null;
  title_en: string; title_ar: string | null; installed_date: string | null;
  warranty_start: string | null; warranty_end: string | null; maintenance_interval_days: number | null;
  last_maintenance_date: string | null; condition: string | null; replacement_due: string | null;
  owner_id: string | null; status: string; version: number;
}
export interface SiteEsgAssetPack {
  settings: SiteEsgAssetSettings;
  site_esg_assessments: SiteEsgAssessment[];
  asset_lifecycles: AssetLifecycleRecord[];
}

export const useSiteEsgAsset = (enabled: boolean) =>
  useQuery({
    queryKey: ['site-esg-asset', 'pack'], staleTime: 15_000, enabled,
    queryFn: () => api.get<SiteEsgAssetPack>('/site-esg-asset'),
  });

export function useSaveSiteEsgAsset() {
  const qc = useQueryClient();
  return useMutation<{ id: string; version: number }, ApiError,
    { kind: 'site_esg_assessment' | 'asset_lifecycle'; record: Record<string, unknown>; reason: string }>({
    mutationFn: ({ kind, record, reason }) => api.post(`/site-esg-asset/${kind}`, { body: { record, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['site-esg-asset'] }); },
  });
}
