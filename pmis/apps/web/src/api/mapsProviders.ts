import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, API_BASE } from './client';
import {
  mobileGeocodePath, mobileMapProviders, mobilePlacesPath, mobileProviderLabel,
  mobileRoutePath, mobileTilePath, type MobileMapProvider,
} from '../../../connectmobile/src/maps';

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

/** Connect Mobile maps surface, wired into this runtime (the Capacitor shell
 * runs this same web app): the phone reads the server mobile-summary (active
 * providers only, no secrets) and calls the unified doors through this server
 * using the shared connectmobile path builders. It never contacts a provider
 * directly and never holds a provider secret. */
export type { MobileMapProvider };
export function useMobileMapProviders() {
  return useQuery({
    queryKey: ['mobileMapProviders'],
    queryFn: async () => mobileMapProviders(
      await api.get<{ providers: MobileMapProvider[] }>('/maps/providers/mobile-summary')),
    retry: false,
  });
}
export const mapMobileProviderLabel = mobileProviderLabel;
export interface MapPlaceResult { provider: string; results: { lat: number; lon: number; label: string; external_id?: string }[] }
export interface MapRouteResult { provider: string; found: boolean; distance_m?: number; duration_s?: number; polyline?: string }
export const mapProviderGeocode = (provider: string, q: string) =>
  api.get<MapPlaceResult>(mobileGeocodePath(provider, q));
export const mapProviderPlaces = (provider: string, q: string) =>
  api.get<MapPlaceResult>(mobilePlacesPath(provider, q));
export const mapProviderRoute = (provider: string, points: [number, number][]) =>
  api.get<MapRouteResult>(mobileRoutePath(provider, points));
/** Same-origin tile address through this server; the provider secret never reaches the browser. */
export const mapProviderTilePath = (provider: string, z: number, x: number, y: number) =>
  `${API_BASE}${mobileTilePath(provider, z, x, y)}`;
