import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** FT-32 PART 2 (contract 0.15.5073): the App Marketplace approval workflow and the release records. Settings > Screens > Marketplace approvals. */
export type MarketplaceApprovals = components['schemas']['MarketplaceApprovals'];
export type MarketplaceRequest = components['schemas']['MarketplaceRequest'];
export type MarketplaceRequestInput = components['schemas']['MarketplaceRequestInput'];
export type MarketplaceRelease = components['schemas']['MarketplaceRelease'];
export type MarketplaceReleaseInput = components['schemas']['MarketplaceReleaseInput'];

const BASE = '/settings/marketplace';
const REQ = ['marketplaceRequests'];
const REL = ['marketplaceReleases'];
const APR = ['marketplaceApprovals'];

export const useMarketplaceApprovals = () => useQuery({ queryKey: APR, retry: false, queryFn: () => api.get<MarketplaceApprovals>(`${BASE}/approvals`) });
export const useMarketplaceRequests = () => useQuery({ queryKey: REQ, retry: false, queryFn: () => api.get<MarketplaceRequest[]>(`${BASE}/requests`) });
export const useMarketplaceReleases = () => useQuery({ queryKey: REL, retry: false, queryFn: () => api.get<MarketplaceRelease[]>(`${BASE}/releases`) });

export function useSaveMarketplaceApprovals() {
  const qc = useQueryClient();
  return useMutation<MarketplaceApprovals, ApiError, { version: number; body: { request_ttl_days: number; alerts: boolean; retention_days: number; reason: string } }>({
    mutationFn: ({ version, body }) => api.put(`${BASE}/approvals`, { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: APR }),
  });
}

export function useCreateMarketplaceRequest() {
  const qc = useQueryClient();
  return useMutation<{ id: string }, ApiError, MarketplaceRequestInput>({
    mutationFn: (body) => api.post(`${BASE}/requests`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: REQ }),
  });
}

export function useWithdrawMarketplaceRequest() {
  const qc = useQueryClient();
  return useMutation<{ ok: boolean }, ApiError, { id: string; reason?: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/requests/${id}/withdraw`, { body: reason ? { reason } : {} }),
    onSettled: () => void qc.invalidateQueries({ queryKey: REQ }),
  });
}

export function useDecideMarketplaceRequest() {
  const qc = useQueryClient();
  return useMutation<{ id: string; row_version: number }, ApiError, { id: string; version: number; approve: boolean; reason: string }>({
    mutationFn: ({ id, version, approve, reason }) => api.put(`${BASE}/requests/${id}/decision`, { version, body: { approve, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: REQ }),
  });
}

export function useApplyMarketplaceRequest() {
  const qc = useQueryClient();
  return useMutation<{ id: string; row_version: number }, ApiError, { id: string; version: number }>({
    mutationFn: ({ id, version }) => api.post(`${BASE}/requests/${id}/apply`, { version }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: REQ }); void qc.invalidateQueries({ queryKey: REL }); },
  });
}

/**
 * Item 7: the metadata of a release package upload. There are deliberately no scan fields:
 * the package itself is uploaded, the server hashes it (that hash is the fingerprint) and
 * scans it, and the recorded verdict is derived from that scan, never from the client.
 */
export interface MarketplaceReleasePackageMeta {
  card_key: string;
  version: string;
  compat_min?: string | null;
  compat_max?: string | null;
  changelog_en?: string | null;
  changelog_ar?: string | null;
  depends_on?: string[] | null;
  conflicts?: string[] | null;
  settings_snapshot?: Record<string, unknown> | null;
  reason: string;
}

export interface MarketplaceReleasePackageResult {
  id: string;
  scan_status: 'scan_pending' | 'scan_pass' | 'scan_fail';
  fingerprint: string;
}

/** POST /settings/marketplace/releases/package (System Admin): multipart `file` + `meta` JSON. */
export function useRecordMarketplaceReleasePackage() {
  const qc = useQueryClient();
  return useMutation<MarketplaceReleasePackageResult, ApiError, { file: File; meta: MarketplaceReleasePackageMeta }>({
    mutationFn: ({ file, meta }) => {
      const form = new FormData();
      form.append('file', file);
      form.append('meta', JSON.stringify(meta));
      return api.post(`${BASE}/releases/package`, { body: form });
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: REL }),
  });
}

/** POST /settings/marketplace/releases/:id/rescan (System Admin, reason, audited): re-scan the stored package bytes. */
export function useRescanMarketplaceRelease() {
  const qc = useQueryClient();
  return useMutation<{ id: string; scan_status: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${BASE}/releases/${id}/rescan`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: REL }),
  });
}

export function useSetMarketplaceReleaseEnabled() {
  const qc = useQueryClient();
  return useMutation<{ id: string; row_version: number }, ApiError, { id: string; version: number; enabled: boolean; reason: string }>({
    mutationFn: ({ id, version, enabled, reason }) => api.put(`${BASE}/releases/${id}/enabled`, { version, body: { enabled, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: REL }),
  });
}
