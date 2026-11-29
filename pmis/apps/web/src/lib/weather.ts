/**
 * N-078 (contract 0.15.837, migration 0837): the weather and access window note. The browser asks the configured forecast source
 * (Settings > Screens > Map; Open-Meteo is the one source for now, no account or key) for the daily forecast of the site's own
 * coordinates and shows the next days with a plain access call. Nothing is sent but the coordinates and the number of days.
 * The access rule is fixed (documented in docs/specs/weather-window.md): a day is poor for site access when it rains 5 mm or more,
 * or the rain chance is 60% or more, or the wind reaches 50 km/h.
 */
export interface WeatherDay {
  date: string; // YYYY-MM-DD, local to the site (the source answers in the coordinates' own timezone)
  tMax: number;
  tMin: number;
  rainMm: number;
  rainChance: number; // percent
  windKmh: number;
  access: 'good' | 'poor';
}

export const POOR_RAIN_MM = 5;
export const POOR_RAIN_CHANCE = 60;
export const POOR_WIND_KMH = 50;

export const accessOf = (rainMm: number, rainChance: number, windKmh: number): 'good' | 'poor' =>
  rainMm >= POOR_RAIN_MM || rainChance >= POOR_RAIN_CHANCE || windKmh >= POOR_WIND_KMH ? 'poor' : 'good';

interface OpenMeteoAnswer {
  daily?: {
    time?: string[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_sum?: number[];
    precipitation_probability_max?: number[];
    wind_speed_10m_max?: number[];
  };
}

/** Zips the daily arrays of the source's answer into one row per day. A short or missing array ends the list; bad rows are dropped. */
export function parseForecast(json: unknown): WeatherDay[] {
  const d = (json as OpenMeteoAnswer | null)?.daily;
  if (!d?.time) return [];
  const out: WeatherDay[] = [];
  for (let i = 0; i < d.time.length; i++) {
    const tMax = d.temperature_2m_max?.[i], tMin = d.temperature_2m_min?.[i];
    const rainMm = d.precipitation_sum?.[i] ?? 0, rainChance = d.precipitation_probability_max?.[i] ?? 0, windKmh = d.wind_speed_10m_max?.[i] ?? 0;
    if (typeof d.time[i] !== 'string' || typeof tMax !== 'number' || typeof tMin !== 'number') continue;
    out.push({ date: d.time[i]!, tMax, tMin, rainMm, rainChance, windKmh, access: accessOf(rainMm, rainChance, windKmh) });
  }
  return out;
}

/** The daily forecast of one point from the configured source (the Open-Meteo answer shape). */
export async function fetchForecast(baseUrl: string, lat: number, lon: number, days: number, fetchFn: typeof fetch = fetch): Promise<WeatherDay[]> {
  const u = new URL(baseUrl);
  u.searchParams.set('latitude', String(lat));
  u.searchParams.set('longitude', String(lon));
  u.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max');
  u.searchParams.set('timezone', 'auto');
  u.searchParams.set('forecast_days', String(days));
  const res = await fetchFn(u.toString());
  if (!res.ok) throw new Error(`forecast ${res.status}`);
  return parseForecast(await res.json());
}
