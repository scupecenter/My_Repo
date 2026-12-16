import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { LatLon } from '@/lib/googleMaps';

/** Audit gap #11 (contract 0.15.9635): everything goes through this server; the key never reaches the browser. */
interface GoogleStatus {
  available: boolean; enabled: boolean; key_configured: boolean;
  tile_source: 'self_hosted' | 'google'; google_layer: 'roadmap' | 'satellite'; geocoding: boolean; region: string;
}
export interface GooglePlace extends LatLon { label: string; place_id?: string }
interface MapGoogleKey { key_configured: boolean; version: number }

const GOOGLE_OFF: GoogleStatus = {
  available: false, enabled: false, key_configured: false, tile_source: 'self_hosted', google_layer: 'roadmap', geocoding: false, region: '',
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

/** Address -> coordinates, through the server (GET /maps/google/geocode). */
export const googleGeocode = (q: string) => api.get<{ results: GooglePlace[] }>('/maps/google/geocode', { query: { q } });
