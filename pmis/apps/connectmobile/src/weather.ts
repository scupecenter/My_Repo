/**
 * Package 12 (Weather) on Connect Mobile: the same server forecast door
 * the web reads (GET /weather/forecast), never a provider host from the
 * phone. The overlay is OFF by default on the server; while OFF the door
 * answers enabled:false and this module serves no sites, whatever the
 * payload carries. No secret exists and none is stored on the device.
 */

/** Central catalogue tab 7 (location_data), package 12. */
export const WEATHER_CATALOG_TAB = { tab: 7, tab_key: 'location_data',
  label_en: 'Location & external data', label_ar: 'الموقع والبيانات الخارجية',
  catalog_ids: ['weather'], default_enabled: false } as const;

export type WeatherProvider = 'open_meteo' | 'met_no';
export type WeatherCond =
  | 'clear' | 'partly' | 'cloudy' | 'fog' | 'rain' | 'storm' | 'snow' | 'dust';

export interface WeatherDay {
  date: string;
  cond: WeatherCond;
  tmax: number | null;
  tmin: number | null;
  rain_mm: number | null;
  rain_prob: number | null;
  wind_kmh: number | null;
  gust_kmh: number | null;
}

export interface WeatherSiteForecast {
  site_id: string;
  provider: WeatherProvider;
  fetched_at: string;
  days: WeatherDay[];
}

export interface WeatherForecast {
  enabled: boolean;
  provider: WeatherProvider;
  days: number;
  thresholds: { rain_mm: number; wind_kmh: number; heat_c: number };
  sites: WeatherSiteForecast[];
  total: number;
  limit: number;
  offset: number;
}

export const WEATHER_LABELS = {
  en: {
    title: 'Weather',
    off: 'Weather is off. An admin can turn it on in Settings.',
    credit_open_meteo: 'Weather data by Open-Meteo.com (CC BY 4.0)',
    credit_met_no: 'Weather data from MET Norway (CC BY 4.0)',
  },
  ar: {
    title: 'الطقس',
    off: 'الطقس مطفأ. يمكن للمسؤول تفعيله من الإعدادات.',
    credit_open_meteo: 'بيانات الطقس من Open-Meteo.com (CC BY 4.0)',
    credit_met_no: 'بيانات الطقس من MET Norway (CC BY 4.0)',
  },
} as const;

/** Paginated forecast path (package 12): limit 1..2000, offset >= 0. */
export function weatherForecastPath(opts: {
  siteIds?: string[];
  limit?: number;
  offset?: number;
}): string {
  const limit = Math.min(2000, Math.max(1, Math.trunc(opts.limit ?? 200) || 200));
  const offset = Math.max(0, Math.trunc(opts.offset ?? 0) || 0);
  const ids = (opts.siteIds ?? []).filter(Boolean).slice(0, 500);
  const q = new URLSearchParams();
  if (ids.length) q.set('site_ids', ids.join(','));
  q.set('limit', String(limit));
  q.set('offset', String(offset));
  return `/weather/forecast?${q.toString()}`;
}

const num = (v: unknown): number | null =>
  (typeof v === 'number' && Number.isFinite(v) ? v : null);
const cond = (v: unknown): WeatherCond =>
  (['clear', 'partly', 'cloudy', 'fog', 'rain', 'storm', 'snow', 'dust'] as const)
    .includes(v as WeatherCond) ? (v as WeatherCond) : 'cloudy';

/**
 * Fail-closed parse of the forecast door answer: anything malformed, and
 * everything while the overlay is OFF, yields no sites.
 */
export function parseWeatherForecast(raw: unknown): WeatherForecast {
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw))
    ? (raw as Record<string, unknown>) : {};
  const provider: WeatherProvider = o.provider === 'met_no' ? 'met_no' : 'open_meteo';
  const th = (o.thresholds && typeof o.thresholds === 'object')
    ? (o.thresholds as Record<string, unknown>) : {};
  const enabled = o.enabled === true && Array.isArray(o.sites);
  const sites: WeatherSiteForecast[] = enabled
    ? (o.sites as unknown[]).flatMap((s): WeatherSiteForecast[] => {
        if (!s || typeof s !== 'object') return [];
        const r = s as Record<string, unknown>;
        if (typeof r.site_id !== 'string' || !Array.isArray(r.days)) return [];
        return [{
          site_id: r.site_id,
          provider: r.provider === 'met_no' ? 'met_no' : 'open_meteo',
          fetched_at: typeof r.fetched_at === 'string' ? r.fetched_at : '',
          days: (r.days as unknown[]).flatMap((d): WeatherDay[] => {
            if (!d || typeof d !== 'object') return [];
            const x = d as Record<string, unknown>;
            if (typeof x.date !== 'string') return [];
            return [{
              date: x.date, cond: cond(x.cond), tmax: num(x.tmax), tmin: num(x.tmin),
              rain_mm: num(x.rain_mm), rain_prob: num(x.rain_prob),
              wind_kmh: num(x.wind_kmh), gust_kmh: num(x.gust_kmh),
            }];
          }),
        }];
      })
    : [];
  return {
    enabled,
    provider,
    days: num(o.days) ?? 3,
    thresholds: {
      rain_mm: num(th.rain_mm) ?? 10,
      wind_kmh: num(th.wind_kmh) ?? 40,
      heat_c: num(th.heat_c) ?? 42,
    },
    sites,
    total: num(o.total) ?? sites.length,
    limit: num(o.limit) ?? 200,
    offset: num(o.offset) ?? 0,
  };
}

/** Transport the shell injects (its authenticated API client); no provider host is ever called from the phone. */
export interface WeatherMobileTransport {
  get(path: string): Promise<unknown>;
}

export interface WeatherMobileView {
  tab: typeof WEATHER_CATALOG_TAB;
  labels: typeof WEATHER_LABELS;
  forecast: WeatherForecast;
  credit: { en: string; ar: string };
}

/**
 * The mobile weather screen's one load: build the paginated forecast path,
 * read it through the shell transport, parse fail-closed, and hand the
 * screen its catalogue tab, bilingual labels and provider credit.
 */
export async function loadWeatherForecast(
  transport: WeatherMobileTransport,
  opts: { siteIds?: string[]; limit?: number; offset?: number } = {},
): Promise<WeatherMobileView> {
  const forecast = parseWeatherForecast(await transport.get(weatherForecastPath(opts)));
  const credit = forecast.provider === 'met_no'
    ? { en: WEATHER_LABELS.en.credit_met_no, ar: WEATHER_LABELS.ar.credit_met_no }
    : { en: WEATHER_LABELS.en.credit_open_meteo, ar: WEATHER_LABELS.ar.credit_open_meteo };
  return { tab: WEATHER_CATALOG_TAB, labels: WEATHER_LABELS, forecast, credit };
}
