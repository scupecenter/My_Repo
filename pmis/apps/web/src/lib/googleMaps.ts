/** Audit gap #11 (migration 9635): small pure helpers of the Google Maps provider. Nothing here contacts Google: the browser only talks to this server. */
import { API_BASE } from '@/api/client';

export type GoogleLayer = 'roadmap' | 'satellite';
export interface LatLon { lat: number; lon: number }

/** The tile template of a Google layer: a path on this server (the API passes the picture through), so the page security policy is unchanged. */
export const googleTileTemplate = (layer: GoogleLayer): string => `${API_BASE}/maps/google/tiles/${layer}/{z}/{x}/{y}`;

/** A Google Maps API key: letters, digits, dash, underscore, 20 to 100 characters (the server checks the same shape). */
const GOOGLE_KEY_RE = /^[A-Za-z0-9_-]{20,100}$/;
export const isGoogleApiKeyShape = (v: string): boolean => GOOGLE_KEY_RE.test(v);

/** The free monthly calls of each feature (the settings screen shows them next to the caps). */
export const GOOGLE_FREE_CAPS = { geocoding: 10000, places: 10000, routes: 10000, tiles: 100000 } as const;

/** Used as a percent of the cap, 0..100; no cap (0) reads 0. */
export const usagePercent = (used: number, cap: number): number => (cap > 0 ? Math.min(100, Math.round((used * 100) / cap)) : 0);

/** One Places session token per search (a billed session, not a secret). */
export const newSessionToken = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** A Street View link at a point. It carries no key and costs nothing. */
export const streetViewUrl = (p: LatLon): string =>
  `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

/** Decode an encoded polyline (Routes API) into points. A broken string reads as no points. */
export function decodePolyline(s: string): LatLon[] {
  const out: LatLon[] = [];
  let lat = 0, lon = 0, i = 0;
  const read = (): number | null => {
    let shift = 0, result = 0, byte: number;
    do {
      if (i >= s.length) return null;
      byte = s.charCodeAt(i++) - 63;
      if (byte < 0) return null;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < s.length) {
    const dLat = read(); if (dLat === null) return [];
    const dLon = read(); if (dLon === null) return [];
    lat += dLat; lon += dLon;
    out.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return out;
}
