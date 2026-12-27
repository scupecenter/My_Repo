/**
 * Connect Mobile maps surface (26+46): the phone reads the server's
 * mobile-summary (active providers only, no secrets) and calls the unified
 * geocode/route doors through the server. It never contacts a provider
 * directly and never holds a provider secret.
 */
export interface MobileMapProvider {
  key: string;
  label_en: string;
  label_ar: string;
  operations: string[];
}
export function mobileMapProviders(summary: { providers?: MobileMapProvider[] } | null | undefined): MobileMapProvider[] {
  return (summary?.providers ?? []).filter((p) => p && typeof p.key === 'string');
}
export function mobileGeocodePath(provider: string, q: string): string {
  return `/maps/providers/geocode?provider=${encodeURIComponent(provider)}&q=${encodeURIComponent(q)}`;
}
export function mobileRoutePath(provider: string, points: [number, number][]): string {
  const pts = points.map(([lat, lon]) => `${lat},${lon}`).join(';');
  return `/maps/providers/route?provider=${encodeURIComponent(provider)}&points=${encodeURIComponent(pts)}`;
}
export function mobileProviderLabel(p: MobileMapProvider, locale: string): string {
  return locale.startsWith('ar') ? p.label_ar : p.label_en;
}

export function mobilePlacesPath(provider: string, q: string): string {
  return `/maps/providers/places?provider=${encodeURIComponent(provider)}&q=${encodeURIComponent(q)}`;
}
export function mobileTilePath(provider: string, z: number, x: number, y: number): string {
  return `/maps/providers/tiles/${encodeURIComponent(provider)}/${z}/${x}/${y}`;
}
