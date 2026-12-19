import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, API_BASE } from './client';
import type { GooglePlace, GoogleSuggestion } from './mapsGoogle';
import type { LatLon } from '@/lib/googleMaps';

/** Alternative maps provider (contract 0.15.9994): everything through this server; the key never reaches the browser. */
export interface AltProviderCfg {
  enabled: boolean; provider_name: string; geocode_base_url: string; route_base_url: string;
  tile_url_template: string; cap_monthly: number; hard_stop: boolean; key_configured: boolean;
  version: number; month: string; used_this_month: number;
}
export const ALT_OFF: AltProviderCfg = {
  enabled: false, provider_name: '', geocode_base_url: '', route_base_url: '', tile_url_template: '',
  cap_monthly: 10000, hard_stop: true, key_configured: false, version: 0, month: '', used_this_month: 0,
};

export function useAltProvider() {
  return useQuery({ queryKey: ['mapAlternativeProvider'], queryFn: () => api.get<AltProviderCfg>('/settings/map-alternative-provider'), retry: false });
}

export interface AltProviderSave extends Omit<AltProviderCfg, 'key_configured' | 'version' | 'month' | 'used_this_month'> {
  key?: string; clear_key?: boolean; clear?: boolean; reason: string; version: number;
}

export function useSaveAltProvider() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: AltProviderSave) => {
      const { version, ...body } = v;
      return api.put<AltProviderCfg>('/settings/map-alternative-provider', { body, version });
    },
    onSuccess: (r) => {
      qc.setQueryData(['mapAlternativeProvider'], r);
      void qc.invalidateQueries({ queryKey: ['alternativeMapsStatus'] });
    },
  });
}

/** What the screens may offer of the alternative provider (no key, no addresses). */
export interface AltStatus {
  available: boolean; enabled: boolean; provider_name: string; key_configured: boolean;
  features: { geocoding: boolean; places: boolean; routing: boolean; tiles: boolean };
}
export const ALT_STATUS_OFF: AltStatus = {
  available: false, enabled: false, provider_name: '', key_configured: false,
  features: { geocoding: false, places: false, routing: false, tiles: false },
};

/** While it loads, or when the call fails, nothing of the alternative provider is offered. */
export function useAltStatus(): AltStatus {
  const q = useQuery({ queryKey: ['alternativeMapsStatus'], queryFn: () => api.get<AltStatus>('/maps/alternative/status'), staleTime: 60_000, retry: false });
  return q.data ?? ALT_STATUS_OFF;
}

/** The tile template of the alternative provider: a path on this server (the API passes the picture through). */
export const altTileTemplate = (): string => `${API_BASE}/maps/alternative/tiles/{z}/{x}/{y}`;

export interface AltTestResult {
  ok: boolean; detail: string;
  services: { service: 'geocoding' | 'routes' | 'tiles'; ok: boolean; detail: string }[];
}

/** One real test call to every configured service (geocoding, routes, tiles), entered or stored values. */
export function useTestAltProvider() {
  return useMutation({
    mutationFn: (v: { geocode_base_url?: string; route_base_url?: string; tile_url_template?: string; key?: string }) =>
      api.post<AltTestResult>('/settings/map-alternative-provider/test', { body: v }),
  });
}

export const altGeocode = (q: string) => api.get<{ results: GooglePlace[] }>('/maps/alternative/geocode', { query: { q } });
export const altReverse = (p: LatLon) => api.get<{ results: GooglePlace[] }>('/maps/alternative/reverse', { query: { lat: String(p.lat), lon: String(p.lon) } });
export const altSuggest = (q: string) => api.get<{ results: GoogleSuggestion[] }>('/maps/alternative/places/autocomplete', { query: { q } });
export const altPlace = (id: string) => api.get<GooglePlace & { name?: string }>(`/maps/alternative/places/${encodeURIComponent(id)}`);
export const altRoute = (points: LatLon[]) =>
  api.get<{ found: boolean; distance_m?: number; duration_s?: number; geometry?: LatLon[] }>('/maps/alternative/route', {
    query: { points: points.map((p) => `${p.lat},${p.lon}`).join(';') },
  });
