/** Audit gap #11 (migration 9635): small pure helpers of the Google Maps provider. Nothing here contacts Google: the browser only talks to this server. */
import { API_BASE } from '@/api/client';

export type GoogleLayer = 'roadmap' | 'satellite';
export interface LatLon { lat: number; lon: number }

/** The tile template of a Google layer: a path on this server (the API passes the picture through), so the page security policy is unchanged. */
export const googleTileTemplate = (layer: GoogleLayer): string => `${API_BASE}/maps/google/tiles/${layer}/{z}/{x}/{y}`;

/** A Google Maps API key: letters, digits, dash, underscore, 20 to 100 characters (the server checks the same shape). */
export const GOOGLE_KEY_RE = /^[A-Za-z0-9_-]{20,100}$/;
export const isGoogleApiKeyShape = (v: string): boolean => GOOGLE_KEY_RE.test(v);
