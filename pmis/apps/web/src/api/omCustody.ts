import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** O&M/ALM PR2 (999721): Site Hub hierarchy + append-only custody; off by default. */
export type NodeClass = 'root' | 'branch' | 'site' | 'sub_site';
export type CustodyPhase = 'DELIVERY' | 'OM' | 'HANDED_BACK';
export type CustodyVerification = 'LEGACY_UNVERIFIED' | 'VERIFIED' | 'DISPUTED';

export interface OmCustodyView {
  enabled: boolean;
  hierarchy: { max_depth: number; require_customer_at_root: boolean; allow_cross_project: boolean };
  custody: {
    disciplines: string[]; require_evidence: boolean; allow_backdating: boolean;
    default_phase: string; legacy_state: string;
  };
  roles: { allow_dynamic: boolean; forbid_admin_escalation: boolean; forbid_break_glass: boolean };
}
export interface OmCustodySettings extends OmCustodyView { version: number }
export interface SiteHierarchy {
  site_id: string; site_code: string; project_id: string | null;
  parent_site_id: string | null; root_site_id: string; node_class: NodeClass;
  customer_id: string | null; effective_customer_id: string | null;
  hierarchy_verification: CustodyVerification; om_custody_phase: CustodyPhase;
  children: { site_id: string; site_code: string; node_class: NodeClass;
    hierarchy_verification: CustodyVerification }[];
}
export interface CustodyState {
  site_id: string; discipline: string;
  contract_owner_party_id: string | null;
  operational_custody_party_id: string | null;
  prev_contract_owner_party_id?: string | null;
  prev_operational_custody_party_id?: string | null;
  custody_phase: CustodyPhase; verification: CustodyVerification;
  effective_at: string | null; transfer_id: string | null; is_default: boolean;
}
export interface CustodyTransfer {
  id: string; site_id: string; discipline: string;
  contract_owner_party_id: string | null; operational_custody_party_id: string | null;
  custody_phase: CustodyPhase; verification: CustodyVerification;
  evidence_ref: string | null; reason: string; effective_at: string;
}

export const useOmCustodyView = () =>
  useQuery({ queryKey: ['om-custody'], queryFn: () => api.get<OmCustodyView>('/om/custody') });
export const useSiteHierarchy = (siteId: string | null) =>
  useQuery({
    queryKey: ['om-custody', 'hierarchy', siteId],
    queryFn: () => api.get<SiteHierarchy>(`/om/sites/${siteId}/hierarchy`),
    enabled: !!siteId,
  });
export const useCustodyState = (siteId: string | null, discipline: string) =>
  useQuery({
    queryKey: ['om-custody', 'state', siteId, discipline],
    queryFn: () => api.get<CustodyState>(
      `/om/sites/${siteId}/custody?discipline=${encodeURIComponent(discipline)}`),
    enabled: !!siteId,
  });
export const useCustodyHistory = (siteId: string | null, discipline: string) =>
  useQuery({
    queryKey: ['om-custody', 'history', siteId, discipline],
    queryFn: () => api.get<{ items: CustodyTransfer[] }>(
      `/om/sites/${siteId}/custody/history?discipline=${encodeURIComponent(discipline)}`),
    enabled: !!siteId,
  });

export interface HierarchyBody {
  parent_site_id: string | null; node_class: NodeClass | null;
  customer_id: string | null; verify: boolean; reason: string;
}
export interface CustodyBody {
  discipline: string;
  contract_owner_party_id: string | null;
  operational_custody_party_id: string | null;
  custody_phase: CustodyPhase; verification: CustodyVerification;
  evidence_ref: string | null; supersedes_id: string | null; reason: string;
}

function useCustodyMutation<TBody>(fn: (body: TBody) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, TBody>({
    mutationFn: fn,
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['om-custody'] }); },
  });
}
export const useSetSiteHierarchy = (siteId: string) =>
  useCustodyMutation<HierarchyBody>((body) => api.put(`/om/sites/${siteId}/hierarchy`, { body }));
export const useRecordCustody = (siteId: string) =>
  useCustodyMutation<CustodyBody>((body) => api.post(`/om/sites/${siteId}/custody/transfers`, { body }));

export const useOmCustodySettings = () =>
  useQuery({
    queryKey: ['settings', 'om'],
    queryFn: () => api.get<OmCustodySettings>('/settings/om'),
  });
export const useSaveOmCustodySettings = () => {
  const qc = useQueryClient();
  return useMutation<OmCustodySettings, ApiError,
    { version: number; reason: string } & OmCustodyView>({
    mutationFn: ({ version, ...body }) => api.put('/settings/om', { body, version }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['settings', 'om'] });
      void qc.invalidateQueries({ queryKey: ['om-custody'] });
    },
  });
};

export interface CmdbAsset {
  id: string; code: string; asset_ref: string; title_en: string;
  parent_asset_id: string | null; site_id: string | null;
  warehouse_serial_id: string | null; asset_class: string | null;
  criticality: 'critical' | 'high' | 'medium' | 'low' | null;
  status: string; condition: string | null;
}
export interface SiteCmdb {
  site_id: string; assets: CmdbAsset[];
  tree: { order: string[]; cyclic: string[]; roots: string[] };
  unmatched: { site_unmatched: number; serial_unmatched: number };
}
export const useSiteCmdb = (siteId: string | null) =>
  useQuery({
    queryKey: ['om-custody', 'cmdb', siteId],
    queryFn: () => api.get<SiteCmdb>(`/om/sites/${siteId}/cmdb`),
    enabled: !!siteId,
  });
export const ASSET_CLASSES = [
  'tower', 'antenna', 'radio_unit', 'baseband', 'transmission', 'fiber',
  'power', 'battery', 'generator', 'rectifier', 'cooling', 'shelter',
  'cabinet', 'other',
] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];
export interface AssetIdentityBody {
  warehouse_serial_id: string | null; parent_asset_id: string | null;
  asset_class: AssetClass | null;
  criticality: 'critical' | 'high' | 'medium' | 'low' | null;
  reason: string;
}
export const useAssignAssetIdentity = (siteId: string) =>
  useCustodyMutation<{ asset_id: string } & AssetIdentityBody>(
    ({ asset_id, ...body }) =>
      api.put(`/om/sites/${siteId}/cmdb/assets/${asset_id}/identity`, { body }));

export const useCmdbBlastRadius = (siteId: string | null, assetId: string | null) =>
  useQuery({
    queryKey: ['om-custody', 'cmdb-blast', siteId, assetId],
    queryFn: () => api.get<{ site_id: string; asset_id: string; affected: string[] }>(
      `/om/sites/${siteId}/cmdb/blast-radius?asset_id=${assetId}`),
    enabled: !!siteId && !!assetId,
  });
