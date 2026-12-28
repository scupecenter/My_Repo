import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile, type ApiError } from './client';

/**
 * Asset register (12800): REL-14 list/detail/CRUD, REL-15 reconciliation,
 * REL-16 PM plans and meter readings, REL-24 disposal. The settings
 * switches ship OFF; the page reads the settings state first and shows the
 * activation notice while the register is off.
 */

export type AssetStatus =
  | 'planned' | 'stored' | 'in_service' | 'under_maintenance'
  | 'warranty_claim' | 'retired' | 'disposed';

export const ASSET_STATUSES: readonly AssetStatus[] = [
  'planned', 'stored', 'in_service', 'under_maintenance', 'warranty_claim', 'retired', 'disposed',
];

export interface AssetRow {
  id: string;
  code: string;
  asset_ref: string;
  site_id: string | null;
  site_ref: string | null;
  site_code: string | null;
  site_name: string | null;
  project_id: string | null;
  parent_asset_id: string | null;
  parent_code: string | null;
  item_id: string | null;
  item_code: string | null;
  item_name: string | null;
  warehouse_serial_id: string | null;
  serial_no: string | null;
  asset_kind: string | null;
  asset_class: string | null;
  criticality: string | null;
  title_en: string;
  title_ar: string | null;
  manufacturer: string | null;
  model: string | null;
  firmware: string | null;
  installed_date: string | null;
  commissioned_at: string | null;
  warranty_start: string | null;
  warranty_end: string | null;
  warranty_days_left: number | null;
  warranty_expiring: boolean;
  maintenance_interval_days: number | null;
  last_maintenance_date: string | null;
  next_maintenance_date: string | null;
  maintenance_due: boolean;
  condition: string | null;
  replacement_due: string | null;
  owner_id: string | null;
  status: AssetStatus;
  purchase_cost: number | string | null;
  currency: string | null;
  cost_source_ref: string | null;
  contract_record_id: string | null;
  contractor_record_id: string | null;
  useful_life_months: number | null;
  salvage_value: number | string | null;
  book_value: number | null;
  age_years: number | null;
  quantity: number | string;
  custody: string | null;
  disposal_method: string | null;
  retired_at: string | null;
  version: number;
  depth?: number;
}

export interface PmPlan {
  id: string;
  code: string;
  title_en: string;
  title_ar: string | null;
  site_id: string | null;
  asset_id: string | null;
  asset_code: string | null;
  asset_class: string | null;
  is_template: boolean;
  trigger_kind: 'calendar' | 'meter';
  interval_days: number | null;
  meter_metric: string | null;
  meter_threshold: number | string | null;
  meter_last_value: number | string | null;
  schedule_mode: 'completion' | 'fixed';
  next_due_at: string | null;
  last_done_at: string | null;
  status: string;
  due?: boolean;
  version: number;
}

export interface DisposalRequest {
  id: string;
  code: string;
  asset_id: string;
  asset_code: string;
  asset_title: string;
  asset_status: string;
  state: 'proposed' | 'approved' | 'dismantling' | 'disposed' | 'rejected';
  reason: string;
  method: string | null;
  certificate_ref: string | null;
  proceeds: number | string | null;
  currency: string | null;
  steering_submission_id: string | null;
  dismantle_record_id: string | null;
  warehouse_return_record_id: string | null;
  candidate_score: { reasons?: string[] } | null;
  proposed_at: string;
  version: number;
}

export interface AssetsSettingsState {
  register: { enabled: boolean; warranty_alert_days: number; maintenance_alert_days: number };
  auto_create: { enabled: boolean; dlp_months: number; groups: Record<string, unknown> };
  pm: { enabled: boolean; next_due_mode: 'completion' | 'fixed' };
  decommission: {
    enabled: boolean; min_age_years: number; cost_ratio: number;
    committee_id: string | null; presenter_id: string | null;
  };
  versions: Record<string, number>;
}

export interface AssetDetail extends AssetRow {
  children: AssetRow[];
  pm_plans: PmPlan[];
  meter_readings: { id: string; metric: string; value: number | string; read_at: string }[];
  disposal_requests: DisposalRequest[];
  work_orders: { entity_id: string; state: string; asset_ref: string | null; title: string | null }[];
}

const KEY = ['assets'] as const;

export const useAssetsSettings = () =>
  useQuery({
    queryKey: [...KEY, 'settings'], staleTime: 15_000,
    queryFn: () => api.get<AssetsSettingsState>('/assets/settings'),
  });

export const useAssetsList = (
  params: { status?: string; asset_class?: string; search?: string; limit?: number } = {},
  enabled = true,
) =>
  useQuery({
    queryKey: [...KEY, 'list', params], enabled, staleTime: 15_000,
    queryFn: () => api.get<{ items: AssetRow[]; total: number; by_status: Record<string, number> }>(
      '/assets', { query: params },
    ),
  });

export const useAssetDetail = (id: string | null, enabled = true) =>
  useQuery({
    queryKey: [...KEY, 'detail', id], enabled: enabled && !!id, staleTime: 15_000,
    queryFn: () => api.get<AssetDetail>(`/assets/${id}`),
  });

export const useAssetTree = (enabled = true) =>
  useQuery({
    queryKey: [...KEY, 'tree'], enabled, staleTime: 15_000,
    queryFn: () => api.get<{ items: AssetRow[] }>('/assets/tree'),
  });

export const useAssetHistory = (id: string | null, enabled = true) =>
  useQuery({
    queryKey: [...KEY, 'history', id], enabled: enabled && !!id, staleTime: 15_000,
    queryFn: () => api.get<{
      items: {
        id: string; event_type: string; from_status: string | null;
        to_status: string | null; reason: string | null; created_at: string;
      }[];
    }>(`/assets/${id}/history`),
  });

export const useAssetReconcile = (enabled = true) =>
  useQuery({
    queryKey: [...KEY, 'reconcile'], enabled, staleTime: 15_000,
    queryFn: () => api.get<{
      serials_without_asset: { serial_id: string; serial_no: string; item_code: string; status: string }[];
      assets_without_serial_on_site: AssetRow[];
    }>('/assets/reconcile'),
  });

export const usePmPlans = (assetId?: string, enabled = true) =>
  useQuery({
    queryKey: [...KEY, 'pm-plans', assetId ?? null], enabled, staleTime: 15_000,
    queryFn: () => api.get<{ items: PmPlan[] }>('/assets/pm-plans', {
      query: assetId ? { asset_id: assetId } : undefined,
    }),
  });

export const useDisposalList = (enabled = true) =>
  useQuery({
    queryKey: [...KEY, 'disposal'], enabled, staleTime: 15_000,
    queryFn: () => api.get<{
      items: DisposalRequest[];
      candidates: (AssetRow & { candidate_score: { reasons?: string[] } })[];
    }>('/assets/disposal-requests'),
  });

function useAssetMutation<T, V>(fn: (v: V) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation<T, ApiError, V>({
    mutationFn: fn,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: KEY }); },
  });
}

export type AssetBody = Partial<Record<string, unknown>> & { code?: string; title_en?: string };

export const useSaveAssetSettings = () =>
  useAssetMutation<AssetsSettingsState, {
    key: string; settings: Record<string, unknown>; reason: string; version?: number;
  }>((body) => api.put('/assets/settings', { body }));

export const useCreateAsset = () =>
  useAssetMutation<AssetRow, { asset: AssetBody; reason: string }>(
    (body) => api.post('/assets', { body }),
  );

export const usePatchAsset = () =>
  useAssetMutation<AssetRow, { id: string; asset: AssetBody; reason: string }>(
    ({ id, ...body }) => api.patch(`/assets/${id}`, { body }),
  );

export const useTransitionAsset = () =>
  useAssetMutation<AssetRow & { pm_plans_created: number }, {
    id: string; to_status: AssetStatus; reason: string;
  }>(({ id, ...body }) => api.post(`/assets/${id}/transition`, { body }));

export const useSavePmPlan = () =>
  useAssetMutation<PmPlan, { plan: Record<string, unknown>; reason: string }>(
    (body) => api.post('/assets/pm-plans', { body }),
  );

export const useCompletePmPlan = () =>
  useAssetMutation<PmPlan, { id: string; reason: string; condition?: string }>(
    ({ id, ...body }) => api.post(`/assets/pm-plans/${id}/complete`, { body }),
  );

export const useMeterReading = () =>
  useAssetMutation<{ plans_due: number }, {
    id: string; metric: string; value: number; reason: string;
  }>(({ id, ...body }) => api.post(`/assets/${id}/meter-readings`, { body }));

export const useProposeDisposal = () =>
  useAssetMutation<DisposalRequest, { asset_id: string; method?: string; reason: string }>(
    (body) => api.post('/assets/disposal-requests', { body }),
  );

export const useDecideDisposal = () =>
  useAssetMutation<DisposalRequest, {
    id: string; action: 'approve' | 'reject' | 'close'; reason: string;
    method?: string; certificate_ref?: string; proceeds?: number; currency?: string;
  }>(({ id, ...body }) => api.post(`/assets/disposal-requests/${id}/decide`, { body }));

export const useImportAssets = () =>
  useAssetMutation<{ created: number; patched: number; errors: unknown[] }, {
    file: File; reason: string;
  }>(({ file, reason }) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('reason', reason);
    return api.post('/assets/import', { body: fd });
  });

export const downloadAssetTemplate = () => downloadFile('/assets/template');
export const downloadAssetExport = () => downloadFile('/assets/export');
