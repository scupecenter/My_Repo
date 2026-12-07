import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { LatLon } from '@/lib/googleMaps';

/** MAPS-GOOGLE-PROVIDER (contract 0.15.8900): everything goes through this server; the key never reaches the browser. */
export interface GoogleStatus {
  available: boolean; enabled: boolean; key_configured: boolean; default_provider: 'osm' | 'google'; region: string;
  features: { geocoding: boolean; places: boolean; routing: boolean; road_tiles: boolean; satellite: boolean; street_view: boolean; click_pin: boolean };
}
export interface GooglePlace extends LatLon { label: string; place_id?: string }
export interface GoogleSuggestion { place_id: string; label: string }
export interface GooglePlaceDetail extends LatLon { label: string; name: string; address: string; place_id: string }
export type GoogleRoute = { found: false } | { found: true; distance_m: number; duration_s: number | null; polyline: string };
export interface GoogleUsage {
  month: string; key_configured: boolean; tier: 'free' | 'paid'; since: 'server_start';
  usage: Record<'geocoding' | 'places' | 'routes' | 'tiles', { used: number; cap: number; alert: boolean; reached: boolean }>;
}

export const GOOGLE_OFF: GoogleStatus = {
  available: false, enabled: false, key_configured: false, default_provider: 'osm', region: '',
  features: { geocoding: false, places: false, routing: false, road_tiles: false, satellite: false, street_view: false, click_pin: false },
};

/** What the screens may offer. While it loads, or when the call fails, nothing of Google is offered. */
export function useGoogleStatus(): GoogleStatus {
  const q = useQuery({ queryKey: ['googleMapsStatus'], queryFn: () => api.get<GoogleStatus>('/maps/google/status'), staleTime: 60_000, retry: false });
  return q.data ?? GOOGLE_OFF;
}
export const useGoogleUsage = (enabled: boolean) => useQuery({ queryKey: ['googleMapsUsage'], enabled, queryFn: () => api.get<GoogleUsage>('/maps/google/usage'), retry: false });

export const googleGeocode = (q: string) => api.get<{ results: GooglePlace[] }>('/maps/google/geocode', { query: { q } });
export const googleReverse = (p: LatLon) => api.get<{ results: GooglePlace[] }>('/maps/google/reverse', { query: { lat: p.lat, lon: p.lon } });
export const googleSuggest = (q: string, session: string, near?: LatLon) =>
  api.get<{ results: GoogleSuggestion[] }>('/maps/google/places/autocomplete', { query: { q, session, lat: near?.lat, lon: near?.lon } });
export const googlePlace = (id: string, session: string) => api.get<GooglePlaceDetail>(`/maps/google/places/${encodeURIComponent(id)}`, { query: { session } });
export const googleRoute = (pts: LatLon[]) => api.get<GoogleRoute>('/maps/google/route', { query: { points: pts.map((p) => `${p.lat},${p.lon}`).join(';') } });
