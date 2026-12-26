import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type DashboardShareLink = S['DashboardShareLink'];
export type DashboardShareResolve = S['DashboardShareResolve'];
export type ShareLinkSettings = S['ShareLinkSettings'];
export type ShareTargetKind = 'dashboard' | 'report' | 'report_pack' | 'board_pack';
/** 999989 (item 24): portal audience bound to one project + one external party. */
export type ShareAudience = 'internal' | 'customer' | 'regulator';

export interface ShareCreateBody {
  label?: string;
  params?: Record<string, string>;
  days?: number;
  reason: string;
  is_public?: boolean;
  target_kind?: ShareTargetKind;
  target_id?: string;
  project_id?: string;
  passcode?: string;
  sensitive?: boolean;
  max_views?: number;
  rate_limit_per_min?: number;
  allow_contacts?: boolean;
  allow_prices?: boolean;
  audience?: ShareAudience;
  external_party_id?: string;
  report_params?: { region_id?: number; from?: string; to?: string; company_id?: string; group_by?: string };
}

/** Share links (0561; public snapshot links 999686, off by default): one engine, internal envelopes + public snapshots. */
export const useShareLinks = (enabled = true) =>
  useQuery({
    queryKey: ['dashboard-share-links'],
    enabled,
    retry: false,
    queryFn: () => api.get<{ items: DashboardShareLink[] }>('/dashboard/share-links').then((r) => r.items),
  });

export const useCreateShareLink = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ShareCreateBody) => api.post<DashboardShareLink & { token: string; path: string }>('/dashboard/share-links', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['dashboard-share-links'] }),
  });
};

export const useRevokeShareLink = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api.post(`/dashboard/share-links/${id}/revoke`, { body: { reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['dashboard-share-links'] }),
  });
};

/** Share-link settings: public_enabled (off by default), allowed targets, TTL, kill switch, contacts/prices. */
export const useShareLinkSettings = (enabled = true) =>
  useQuery({
    queryKey: ['dashboard-share-link-settings'],
    enabled,
    retry: false,
    queryFn: () => api.get<ShareLinkSettings>('/dashboard/share-links/settings'),
  });

export const useSaveShareLinkSettings = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Omit<ShareLinkSettings, 'version' | 'can_edit'> & { reason: string }) =>
      api.put<ShareLinkSettings>('/dashboard/share-links/settings', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['dashboard-share-link-settings'] }),
  });
};

export const useShareLinkKillSwitch = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { on: boolean; reason: string }) =>
      api.post<ShareLinkSettings>('/dashboard/share-links/kill-switch', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['dashboard-share-link-settings'] }),
  });
};

/** The envelope of an opened internal link (label + dashboard query). 404 unknown, 410 expired or revoked. */
export const useResolveShareLink = (token: string) =>
  useQuery({
    queryKey: ['dashboard-shared', token],
    retry: false,
    staleTime: Infinity,
    queryFn: () => api.get<DashboardShareResolve>(`/dashboard/shared/${token}`),
  });
