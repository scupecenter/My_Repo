import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { LatLon } from '@/lib/googleMaps';

/** Audit gap #11 (contract 0.15.9635): everything goes through this server; the key never reaches the browser. */
interface GoogleFeatures {
  geocoding: boolean; places: boolean; routing: boolean; road_tiles: boolean; satellite: boolean; street_view: boolean; click_pin: boolean;
}
export interface GoogleStatus {
  available: boolean; enabled: boolean; key_configured: boolean;
  tile_source: 'self_hosted' | 'google'; google_layer: 'roadmap' | 'satellite'; geocoding: boolean; region: string;
  features: GoogleFeatures;
}
export interface GooglePlace extends LatLon { label: string; place_id?: string }
interface MapGoogleKey { key_configured: boolean; version: number }

export const GOOGLE_OFF: GoogleStatus = {
  available: false, enabled: false, key_configured: false, tile_source: 'self_hosted', google_layer: 'roadmap', geocoding: false, region: '',
  features: { geocoding: false, places: false, routing: false, road_tiles: false, satellite: false, street_view: false, click_pin: false },
};

/** What the screens may offer. While it loads, or when the call fails, nothing of Google is offered. */
export function useGoogleStatus(): GoogleStatus {
  const q = useQuery({ queryKey: ['googleMapsStatus'], queryFn: () => api.get<GoogleStatus>('/maps/google/status'), staleTime: 60_000, retry: false });
  return q.data ?? GOOGLE_OFF;
}

/** Whether a Google Maps API key is stored (admin.settings view). The key itself is never returned. */
export function useMapGoogleKey() {
  return useQuery({ queryKey: ['mapGoogleKey'], queryFn: () => api.get<MapGoogleKey>('/settings/map-google-key'), retry: false });
}

/** Save a new key, or remove it (clear). System Admin, step-up (the client prompts), reason and If-Match
 * on the version last read. The key is write-only: it is sent, never read back. */
export function useSaveMapGoogleKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { key?: string; clear?: boolean; reason: string; version: number }) =>
      api.put<MapGoogleKey>('/settings/map-google-key', { body: { key: v.key, clear: v.clear, reason: v.reason }, version: v.version }),
    onSuccess: (r) => {
      qc.setQueryData(['mapGoogleKey'], r);
      void qc.invalidateQueries({ queryKey: ['googleMapsStatus'] });
    },
  });
}

/** One real test call to each configured Google service with the entered key, or the stored sealed key when none is entered.
 * System Admin with step-up (the client prompts); returns only ok + detail, never the key. */
export function useTestMapGoogleKey() {
  return useMutation({
    mutationFn: (key?: string) => api.post<{ ok: boolean; detail: string }>('/settings/map-google-key/test', { body: key ? { key } : {} }),
  });
}

/** Address -> coordinates, through the server (GET /maps/google/geocode). */
export const googleGeocode = (q: string) => api.get<{ results: GooglePlace[] }>('/maps/google/geocode', { query: { q } });

/** One place suggestion while typing (Places, through the server). */
export interface GoogleSuggestion { place_id: string; label: string }
/** The monthly use of each feature against its cap (admin.settings view). */
export interface GoogleUsage {
  month: string; key_configured: boolean; tier: 'free' | 'paid'; since: 'month_start';
  usage: Record<'geocoding' | 'places' | 'routes' | 'tiles', { used: number; cap: number; alert: boolean; reached: boolean }>;
}

/** Point -> address, through the server (GET /maps/google/reverse). */
export const googleReverse = (p: LatLon) => api.get<{ results: GooglePlace[] }>('/maps/google/reverse', { query: { lat: String(p.lat), lon: String(p.lon) } });

/** Place suggestions while typing, one billed session per search (GET /maps/google/places/autocomplete). */
export const googleSuggest = (q: string, session: string, near?: LatLon) =>
  api.get<{ results: GoogleSuggestion[] }>('/maps/google/places/autocomplete', { query: { q, session, ...(near ? { lat: String(near.lat), lon: String(near.lon) } : {}) } });

/** One place by id, in the same session (GET /maps/google/places/:id). */
export const googlePlace = (id: string, session: string) =>
  api.get<GooglePlace & { name?: string }>(`/maps/google/places/${encodeURIComponent(id)}`, { query: { session } });

/** Road route of the planned stops (GET /maps/google/route). */
export const googleRoute = (points: LatLon[]) =>
  api.get<{ found: boolean; distance_m?: number; duration_s?: number; polyline?: string }>('/maps/google/route', {
    query: { points: points.map((p) => `${p.lat},${p.lon}`).join(';') },
  });

/** The monthly counters for the settings screen. Disabled (no call) when the reader cannot view settings. */
export function useGoogleUsage(enabled: boolean) {
  return useQuery({ queryKey: ['googleMapsUsage'], queryFn: () => api.get<GoogleUsage>('/maps/google/usage'), retry: false, enabled });
}
