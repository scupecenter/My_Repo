/** MAPS-GOOGLE-PROVIDER (migration 8900): small pure helpers of the Google Maps provider. Nothing here contacts Google: the browser only talks to this server. */
import { API_BASE } from '@/api/client';

export type GoogleLayer = 'roadmap' | 'satellite';
export interface LatLon { lat: number; lon: number }

/** The tile template of a layer: a path on this server (the API passes the picture through), so the page security policy is unchanged. */
export const googleTileTemplate = (layer: GoogleLayer): string => `${API_BASE}/maps/google/tiles/${layer}/{z}/{x}/{y}`;

/** The Street View link. No key and no billing: it opens Google Maps in a new tab at the point. */
export const streetViewUrl = (p: LatLon): string => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

/** Decodes a Google encoded polyline (precision 5). Bounded: at most 20000 points. */
export function decodePolyline(s: string): LatLon[] {
  const out: LatLon[] = [];
  let i = 0, lat = 0, lon = 0;
  const next = (): number | null => {
    let shift = 0, result = 0, b: number;
    do {
      if (i >= s.length) return null;
      b = s.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && shift < 35);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < s.length && out.length < 20000) {
    const dLat = next(); if (dLat === null) break;
    const dLon = next(); if (dLon === null) break;
    lat += dLat; lon += dLon;
    out.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return out;
}

/** A random session token for the Places calls (typing and the one details call make one billed session). */
export const newSessionToken = (): string => (globalThis.crypto?.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => ((Number(c) ^ (Math.random() * 16)) >> (Number(c) / 4)).toString(16)));

/** The share of a monthly cap used, 0 when there is no cap. */
export const usagePercent = (used: number, cap: number): number => (cap > 0 ? Math.min(100, Math.round((used * 100) / cap)) : 0);

/** The free monthly calls of Google per feature, global USD price list of Google Maps Platform (check the price page before relying on it). */
export const GOOGLE_FREE_CAPS = { geocoding: 10000, places: 10000, routes: 10000, tiles: 100000 } as const;
