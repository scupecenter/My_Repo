/** N-136: the two free forecast sources and the one shape the app stores (a list of days). Pure functions, no I/O, so the tests need no network. */

export type Provider = "open_meteo" | "met_no";
export type Cond = "clear" | "partly" | "cloudy" | "fog" | "rain" | "storm" | "snow" | "dust";

export interface WeatherDay {
  date: string;
  cond: Cond;
  tmax: number | null;
  tmin: number | null;
  rain_mm: number | null;
  rain_prob: number | null;
  wind_kmh: number | null;
  gust_kmh: number | null;
}

/** The hosts the job may call. The URL is built here from numbers only; nothing a user types reaches it. */
export const PROVIDER_HOSTS: Record<Provider, string> = { open_meteo: "api.open-meteo.com", met_no: "api.met.no" };

const num = (v: unknown, d = 1): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const coord = (n: number) => n.toFixed(4);

export function openMeteoUrl(lat: number, lon: number, days: number): string {
  const daily = "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max";
  return `https://${PROVIDER_HOSTS.open_meteo}/v1/forecast?latitude=${coord(lat)}&longitude=${coord(lon)}&daily=${daily}&forecast_days=${days}&timezone=auto`;
}

export function metNoUrl(lat: number, lon: number): string {
  return `https://${PROVIDER_HOSTS.met_no}/weatherapi/locationforecast/2.0/compact?lat=${coord(lat)}&lon=${coord(lon)}`;
}

/** WMO weather interpretation codes (Open-Meteo) to the app's conditions. */
export function wmoCond(code: number | null): Cond {
  if (code === null) return "cloudy";
  if (code === 0 || code === 1) return "clear";
  if (code === 2) return "partly";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if (code >= 95) return "storm";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  return "cloudy";
}

/** MET Norway symbol codes (clearsky_day, lightrain, heavyrainandthunder ...) to the app's conditions. */
export function metCond(symbol: string | null): Cond {
  if (!symbol) return "cloudy";
  const s = symbol.replace(/_(day|night|polartwilight)$/, "");
  if (s.includes("thunder")) return "storm";
  if (s.includes("snow") || s.includes("sleet")) return "snow";
  if (s.includes("rain")) return "rain";
  if (s === "fog") return "fog";
  if (s === "clearsky" || s === "fair") return "clear";
  if (s === "partlycloudy") return "partly";
  return "cloudy";
}

/** Open-Meteo `daily` block to days. Returns [] when the answer is not the expected shape. */
export function parseOpenMeteo(j: unknown): WeatherDay[] {
  const d = (j as { daily?: Record<string, unknown[]> } | null)?.daily;
  if (!d || !Array.isArray(d.time)) return [];
  return d.time.slice(0, 16).flatMap((t, i): WeatherDay[] => {
    if (typeof t !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return [];
    const at = (k: string) => (Array.isArray(d[k]) ? d[k]![i] : null);
    const code = num(at("weather_code"), 0);
    return [{
      date: t, cond: wmoCond(code), tmax: num(at("temperature_2m_max")), tmin: num(at("temperature_2m_min")), rain_mm: num(at("precipitation_sum")),
      rain_prob: num(at("precipitation_probability_max"), 0), wind_kmh: num(at("wind_speed_10m_max")), gust_kmh: num(at("wind_gusts_10m_max")),
    }];
  });
}

interface MetStep {
  time: string;
  data?: {
    instant?: { details?: { air_temperature?: number; wind_speed?: number; wind_speed_of_gust?: number } };
    next_1_hours?: { summary?: { symbol_code?: string }; details?: { precipitation_amount?: number } };
    next_6_hours?: { summary?: { symbol_code?: string }; details?: { precipitation_amount?: number } };
  };
}

/** The calendar day of an instant in the given IANA zone (the deployment zone has no daylight saving, so a day is stable). */
function dayIn(iso: string, zone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

/** MET Norway compact answer to days: max and min temperature, summed rain, strongest wind (m/s to km/h), the symbol nearest noon. */
export function parseMetNo(j: unknown, days: number, zone = "Africa/Tripoli"): WeatherDay[] {
  const ts = (j as { properties?: { timeseries?: MetStep[] } } | null)?.properties?.timeseries;
  if (!Array.isArray(ts)) return [];
  const by = new Map<string, { tmax: number | null; tmin: number | null; rain: number; hasRain: boolean; wind: number | null; gust: number | null; sym: string | null; symDist: number }>();
  for (const s of ts) {
    if (!s || typeof s.time !== "string" || Number.isNaN(Date.parse(s.time))) continue;
    const day = dayIn(s.time, zone);
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hour12: false }).format(new Date(s.time))) % 24;
    const a = by.get(day) ?? { tmax: null, tmin: null, rain: 0, hasRain: false, wind: null, gust: null, sym: null, symDist: 99 };
    const ins = s.data?.instant?.details;
    if (typeof ins?.air_temperature === "number") {
      a.tmax = a.tmax === null ? ins.air_temperature : Math.max(a.tmax, ins.air_temperature);
      a.tmin = a.tmin === null ? ins.air_temperature : Math.min(a.tmin, ins.air_temperature);
    }
    if (typeof ins?.wind_speed === "number") a.wind = Math.max(a.wind ?? 0, ins.wind_speed * 3.6);
    if (typeof ins?.wind_speed_of_gust === "number") a.gust = Math.max(a.gust ?? 0, ins.wind_speed_of_gust * 3.6);
    // hourly steps carry next_1_hours; later steps (every 6 hours) carry only next_6_hours, so each hour of rain is counted once
    const r1 = s.data?.next_1_hours?.details?.precipitation_amount;
    const r6 = s.data?.next_6_hours?.details?.precipitation_amount;
    if (typeof r1 === "number") { a.rain += r1; a.hasRain = true; } else if (typeof r6 === "number" && !s.data?.next_1_hours) { a.rain += r6; a.hasRain = true; }
    const sym = s.data?.next_6_hours?.summary?.symbol_code ?? s.data?.next_1_hours?.summary?.symbol_code ?? null;
    const dist = Math.abs(hour - 12);
    if (sym && dist < a.symDist) { a.sym = sym; a.symDist = dist; }
    by.set(day, a);
  }
  return [...by.entries()].sort(([x], [y]) => (x < y ? -1 : 1)).slice(0, days).map(([date, a]) => ({
    date, cond: metCond(a.sym), tmax: num(a.tmax), tmin: num(a.tmin), rain_mm: a.hasRain ? num(a.rain) : null, rain_prob: null, wind_kmh: num(a.wind), gust_kmh: num(a.gust),
  }));
}
