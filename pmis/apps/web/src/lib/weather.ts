import type { WeatherDay, WeatherForecast } from "@/api/weather";

export type Risk = "rain" | "wind" | "heat";
export const RISKS: Risk[] = ["rain", "wind", "heat"];

/** The days of one site, or [] (no forecast yet, or the overlay is off). */
export function daysOf(f: WeatherForecast | undefined, siteId: string): WeatherDay[] {
  if (!f?.enabled) return [];
  return f.sites.find((s) => s.site_id === siteId)?.days ?? [];
}

/** What a day threatens, by the thresholds of Settings: heavy rain (or a storm), strong wind or gusts, heat. */
export function risksOf(d: WeatherDay, th: WeatherForecast["thresholds"]): Risk[] {
  const out: Risk[] = [];
  if ((d.rain_mm ?? 0) >= th.rain_mm || d.cond === "storm") out.push("rain");
  if (Math.max(d.wind_kmh ?? 0, d.gust_kmh ?? 0) >= th.wind_kmh) out.push("wind");
  if ((d.tmax ?? -99) >= th.heat_c) out.push("heat");
  return out;
}

/** The credit the free source asks for. Shown wherever a forecast is shown. */
export const CREDIT: Record<string, { text: string; href: string }> = {
  open_meteo: { text: "Weather data by Open-Meteo.com (CC BY 4.0)", href: "https://open-meteo.com/" },
  met_no: { text: "Weather data from MET Norway (CC BY 4.0)", href: "https://api.met.no/" },
};

/** The access call of one day for the field note: poor when heavy rain (or a storm) or strong wind crosses the thresholds of Settings; heat alone does not block access. */
export const accessOf = (d: WeatherDay, th: WeatherForecast["thresholds"]): "good" | "poor" => {
  const r = risksOf(d, th);
  return r.includes("rain") || r.includes("wind") ? "poor" : "good";
};
