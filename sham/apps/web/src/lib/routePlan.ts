import type { SiteMapItem } from './siteMap';

/**
 * N-081: the route planner of the site map. Pure functions: the ordered stops, the distance, the nearest-next order and the map link built from the Map setting
 * `route_link_url` (a template with {points}; empty = the built-in default). Nothing is stored and no outside service is called: the link opens in the person's own browser.
 */
export type Stop = Pick<SiteMapItem, 'id' | 'site_code' | 'name' | 'name_ar' | 'region_id' | 'latitude' | 'longitude'>;
export const DEFAULT_ROUTE_LINK = 'https://www.google.com/maps/dir/{points}';
/** The most stops the default link accepts; more are kept in the plan but the link takes the first ones and the panel says so. */
export const ROUTE_LINK_MAX = 10;

const rad = (d: number) => (d * Math.PI) / 180;
/** Great-circle distance in km between two points. */
export function km(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const dLat = rad(b.latitude - a.latitude), dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const has = (s: Stop): s is Stop & { latitude: number; longitude: number } => s.latitude !== null && s.longitude !== null && s.latitude !== undefined && s.longitude !== undefined;

/** Total km along the stops in the given order (stops without coordinates are skipped). */
export function routeKm(stops: Stop[]): number {
  const p = stops.filter(has);
  let t = 0;
  for (let i = 1; i < p.length; i++) t += km(p[i - 1], p[i]);
  return t;
}

/** Nearest-next order that keeps the first stop where it is (the start of the day). A simple, explainable rule, not an optimiser. */
export function nearestOrder(stops: Stop[]): Stop[] {
  const withXY = stops.filter(has), without = stops.filter((s) => !has(s));
  if (withXY.length < 3) return stops;
  const left = withXY.slice(1), out = [withXY[0]];
  while (left.length) {
    const last = out[out.length - 1];
    let bi = 0;
    for (let i = 1; i < left.length; i++) if (km(last, left[i]) < km(last, left[bi])) bi = i;
    out.push(left.splice(bi, 1)[0]);
  }
  return [...out, ...without];
}

/** Move one stop up (-1) or down (+1). */
export function moveStop<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const n = [...list];
  [n[i], n[j]] = [n[j], n[i]];
  return n;
}

/** The link of the route: "lat,lon" per stop joined by "/" put into the template. Needs two stops with coordinates; the template must be an https address with {points}. */
export function routeLink(stops: Stop[], template: string): string | null {
  const t = template.trim() === '' ? DEFAULT_ROUTE_LINK : template.trim();
  if (!/^https:\/\//.test(t) || !t.includes('{points}')) return null;
  const pts = stops.filter(has).slice(0, ROUTE_LINK_MAX).map((s) => `${s.latitude.toFixed(6)},${s.longitude.toFixed(6)}`);
  if (pts.length < 2) return null;
  return t.replace('{points}', pts.join('/'));
}
