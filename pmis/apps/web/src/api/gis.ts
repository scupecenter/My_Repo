import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { GisCollectionInput, GisLayerDef, GisNetwork, GisOverview } from '@/lib/gis';

/** ISDP-08 (migration 12308): the GIS network layer doors. OSM base; Google only as the 9635 settings option. */
export const useGisOverview = (projectCode?: string) =>
  useQuery({
    queryKey: ['gis-overview', projectCode ?? ''],
    queryFn: () => api.get<GisOverview>('/gis/overview', { query: projectCode ? { project_code: projectCode } : undefined }),
    staleTime: 30_000,
    retry: false,
  });

export interface GisRoute {
  network_id: string;
  provider: string;
  start: { lat: number; lon: number };
  stops: { id: string; site_code: string; name: string; lat: number; lon: number; leg_m: number; total_m: number; late_tasks?: number }[];
  total_m: number;
  navigation_link: string;
  sites_without_coordinates: number;
}

export const gisRoute = (networkId: string, at?: { lat: number; lon: number }) =>
  api.get<GisRoute>('/gis/route', { query: { network_id: networkId, ...(at ? { lat: at.lat, lon: at.lon } : {}) } });

export function useSaveGisNetwork() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: Record<string, unknown> & { id?: string }) =>
      v.id ? api.put<GisNetwork>(`/gis/networks/${v.id}`, { body: v }) : api.post<GisNetwork>('/gis/networks', { body: v }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['gis-overview'] }),
  });
}

export function useAssignGisSites() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { networkId: string; siteIds: string[]; role?: string }) =>
      api.post<GisNetwork>(`/gis/networks/${v.networkId}/sites`, { body: { site_ids: v.siteIds, role: v.role } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['gis-overview'] }),
  });
}

export function useSaveGisLayers() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { layers: GisLayerDef[]; reason: string }) =>
      api.put<GisLayerDef[]>('/gis/layers', { body: v }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['gis-overview'] }),
  });
}

export interface GisCollection {
  id: string;
  client_id: string;
  site_id: string;
  site_code?: string;
  geofence_status: 'inside' | 'outside' | 'unknown';
  distance_m: number | null;
  state: string;
  replayed?: boolean;
  created_at: string;
}

/** One field point now (online); offline it goes through the field outbox with the same client_id. */
export const gisCollect = (input: GisCollectionInput) =>
  api.post<GisCollection>('/gis/field-collections', { body: input, idempotencyKey: input.client_id });

export const useGisCollections = (state?: string) =>
  useQuery({
    queryKey: ['gis-collections', state ?? ''],
    queryFn: () => api.get<GisCollection[]>('/gis/field-collections', { query: state ? { state } : undefined }),
    retry: false,
  });

export function useReviewGisCollection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; state: 'reviewed' | 'accepted' | 'rejected'; note?: string }) =>
      api.post<GisCollection>(`/gis/field-collections/${v.id}/review`, { body: { state: v.state, note: v.note } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['gis-collections'] });
      void qc.invalidateQueries({ queryKey: ['gis-overview'] });
    },
  });
}

export interface GisAiDraft {
  id: string;
  state: 'draft' | 'approved' | 'rejected';
  prompt: string;
  draft: { findings?: string[]; applied?: boolean };
  created_at: string;
}

/** AI/Ask draft only: created for human review, approval applies nothing by itself. */
export const gisAiDraft = (v: { project_code?: string; network_id?: string; prompt: string }) =>
  api.post<GisAiDraft>('/gis/ai-drafts', { body: v });

export const gisAiDecide = (id: string, state: 'approved' | 'rejected') =>
  api.post<GisAiDraft>(`/gis/ai-drafts/${id}/decide`, { body: { state } });
