import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** Maps providers 26+46: catalogue + lifecycle. Secrets are write-only, never returned. */
export interface MapProviderState {
  key: string; template_key: string; tab: string; label_en: string; label_ar: string; default_enabled: boolean;
  secret_required: boolean; secret_fields: string[]; hosts: string[]; operations: string[];
  pagination: string; attribution: string;
  config_fields: { key: string; kind: string; label_en: string; label_ar: string; options?: string[] }[];
  enabled: boolean; active: boolean; exists: boolean; test_fresh: boolean; fingerprint: string;
  has_secret: boolean; config: Record<string, unknown>; field_mapping: Record<string, string>;
  conflict_policy: string; test_status: string | null; tested_at: string | null; version: number;
}
export interface MapPlace { lat: number; lon: number; label: string; external_id?: string }

export function useMapProviders() {
  return useQuery({
    queryKey: ['mapProviders'],
    queryFn: () => api.get<{ tab: string; providers: MapProviderState[] }>('/maps/providers'),
    retry: false,
  });
}
export function useSaveMapProvider() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { provider: string; config: Record<string, unknown>; secret?: string; clear_secret?: boolean;
      field_mapping: Record<string, string>; conflict_policy: string; reason: string; version: number }) =>
      api.put(`/settings/maps-providers/${v.provider}`, {
        body: { config: v.config, secret: v.secret, clear_secret: v.clear_secret, field_mapping: v.field_mapping, conflict_policy: v.conflict_policy, reason: v.reason },
        version: v.version,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['mapProviders'] }),
  });
}
export const testMapProvider = (provider: string) =>
  api.post<{ ok: boolean; detail: string }>(`/settings/maps-providers/${provider}/test`, { body: {} });
export const activateMapProvider = (provider: string) =>
  api.post(`/settings/maps-providers/${provider}/activate`, { body: {} });
export const deactivateMapProvider = (provider: string) =>
  api.post(`/settings/maps-providers/${provider}/deactivate`, { body: {} });
export const deleteMapProvider = (provider: string) =>
  api.del(`/settings/maps-providers/${provider}`);
export const providerGeocode = (provider: string, q: string) =>
  api.get<{ results: MapPlace[] }>('/maps/providers/geocode', { query: { provider, q } });
export const providerRoute = (provider: string, points: string) =>
  api.get<{ found: boolean; distance_m?: number; duration_s?: number }>('/maps/providers/route', { query: { provider, points } });
export const providerTilePath = (provider: string, z: number, x: number, y: number) =>
  `/maps/providers/tiles/${provider}/${z}/${x}/${y}`;
export const providerPlaces = (provider: string, q: string) =>
  api.get<{ results: MapPlace[] }>('/maps/providers/places', { query: { provider, q } });
