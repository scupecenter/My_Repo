/** N-099: distance between two points on the earth (haversine) and its text in the unit chosen in Settings > Screens > Field mode. Pure and offline. */
export type DistanceUnit = 'km' | 'mi';
export type LatLon = { lat: number; lon: number };

const R_KM = 6371.0088;
const rad = (d: number): number => (d * Math.PI) / 180;

export function distanceKm(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Metres (to 10 m) under 1 km, yards under half a mile, else one decimal under 10 and whole numbers above. */
export function formatDistance(km: number, unit: DistanceUnit): string {
  if (unit === 'mi') {
    const mi = km / 1.609344;
    return mi < 0.5 ? `${Math.round(mi * 1760 / 10) * 10} yd` : `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
  }
  return km < 1 ? `${Math.round(km * 100) * 10} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

/** Sites with coordinates sorted nearest first; sites without coordinates follow in their given order. */
export function nearestFirst<T extends { id: string }>(sites: T[], coords: Record<string, LatLon | null | undefined>, from: LatLon): (T & { km: number | null })[] {
  const withKm = sites.map((s) => { const c = coords[s.id]; return { ...s, km: c ? distanceKm(from, c) : null }; });
  return [...withKm.filter((s) => s.km !== null).sort((a, b) => (a.km as number) - (b.km as number)), ...withKm.filter((s) => s.km === null)];
}
