import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSun, Snowflake, Sun, Wind, Thermometer, CloudSunRain } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useWeatherForecast, type WeatherDay } from "@/api/weather";
import { CREDIT, daysOf, risksOf, RISKS, type Risk } from "@/lib/weather";

const ICON = { clear: Sun, partly: CloudSun, cloudy: Cloud, fog: CloudFog, rain: CloudRain, storm: CloudLightning, snow: Snowflake, dust: Wind } as const;
const RISK_ICON = { rain: CloudSunRain, wind: Wind, heat: Thermometer } as const;

export function CondIcon({ cond, size = 14 }: { cond: WeatherDay["cond"]; size?: number }) {
  const { t } = useTranslation();
  const I = ICON[cond] ?? Cloud;
  return <I size={size} aria-label={t(`weather.cond.${cond}`)} role="img" />;
}

/** A small chip with the forecast of one site on one day (the Daily Plan row): icon, high, and a warning mark when a threshold is crossed. Nothing while the overlay is off or no forecast exists. */
export function WeatherBadge({ siteId, date, testid }: { siteId: string; date?: string; testid?: string }) {
  const { t } = useTranslation();
  const q = useWeatherForecast();
  const days = daysOf(q.data, siteId);
  const d = date ? days.find((x) => x.date === date) : days[0];
  if (!q.data?.enabled || !d) return null;
  const risks = risksOf(d, q.data.thresholds);
  const label = [t(`weather.cond.${d.cond}`), d.tmax !== null ? `${Math.round(d.tmax)}°` : "", ...risks.map((r) => t(`weather.risk.${r}`))].filter(Boolean).join(", ");
  return (
    <span className={`chip ms-1 gap-1 border align-middle text-xs ${risks.length ? "border-late bg-lateBg text-lateInk" : "border-line text-mute"}`} title={label} aria-label={label} data-testid={testid ?? `weather-badge-${siteId}`} data-risk={risks.join(" ") || undefined}>
      <CondIcon cond={d.cond} size={12} />
      {d.tmax !== null && <span className="tnum" dir="ltr">{Math.round(d.tmax)}°</span>}
      {risks.map((r) => { const I = RISK_ICON[r]; return <I key={r} size={11} aria-hidden />; })}
    </span>
  );
}

export function WeatherCredit({ provider }: { provider: string }) {
  const c = CREDIT[provider];
  if (!c) return null;
  return <a className="text-xs text-mute underline" href={c.href} target="_blank" rel="noreferrer noopener" data-testid="weather-credit">{c.text}</a>;
}

/** The days of one site as cards that wrap on a phone (the Site Map card). */
export function WeatherStrip({ siteId }: { siteId: string }) {
  const { t, i18n } = useTranslation();
  const q = useWeatherForecast();
  const days = daysOf(q.data, siteId);
  if (!q.data?.enabled) return null;
  const fmt = (iso: string) => new Intl.DateTimeFormat(i18n.language === "ar" ? "ar-LY" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  return (
    <section className="mt-3" aria-label={t("weather.title")} data-testid="weather-strip">
      <h3 className="mb-1 font-semibold">{t("weather.title")}</h3>
      {days.length === 0 ? <p className="text-sm text-mute" data-testid="weather-strip-empty">{t("weather.none_yet")}</p> : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2">
          {days.map((d) => {
            const risks = risksOf(d, q.data!.thresholds);
            return (
              <li key={d.date} className={`card p-2 text-sm ${risks.length ? "border-late" : ""}`} data-testid={`weather-day-${d.date}`} data-risk={risks.join(" ") || undefined}>
                <div className="flex items-center justify-between gap-1"><span className="font-semibold">{fmt(d.date)}</span><CondIcon cond={d.cond} size={18} /></div>
                <div className="tnum" dir="ltr">{d.tmax !== null ? `${Math.round(d.tmax)}°` : "—"} <span className="text-mute">/ {d.tmin !== null ? `${Math.round(d.tmin)}°` : "—"}</span></div>
                <div className="text-xs text-mute"><span dir="ltr">{d.rain_mm ?? "—"} mm{d.rain_prob !== null ? ` · ${d.rain_prob}%` : ""}</span></div>
                <div className="text-xs text-mute"><span dir="ltr">{d.wind_kmh !== null ? `${Math.round(d.wind_kmh)} km/h` : "—"}</span></div>
                {risks.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{risks.map((r) => <span key={r} className="chip bg-lateBg text-lateInk text-xs" data-testid={`weather-risk-${d.date}-${r}`}>{t(`weather.risk.${r}`)}</span>)}</div>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-1"><WeatherCredit provider={q.data.provider} /></p>
    </section>
  );
}

/** The map overlay: the sites in view whose coming days cross a threshold, worst first. A click opens the site card. */
export function WeatherPanel({ sites, onOpen }: { sites: { id: string; site_code: string }[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const q = useWeatherForecast();
  const rows = useMemo(() => {
    if (!q.data?.enabled) return [];
    const th = q.data.thresholds;
    return sites.flatMap((s) => {
      const days = daysOf(q.data, s.id);
      const set = new Set<Risk>();
      let n = 0;
      days.forEach((d) => { const r = risksOf(d, th); if (r.length) n++; r.forEach((x) => set.add(x)); });
      return n > 0 ? [{ ...s, n, risks: RISKS.filter((r) => set.has(r)), first: days.find((d) => risksOf(d, th).length)?.date ?? "" }] : [];
    }).sort((a, b) => b.n - a.n || a.first.localeCompare(b.first) || a.site_code.localeCompare(b.site_code));
  }, [q.data, sites]);
  if (!q.data?.enabled) return null;
  const covered = sites.filter((s) => daysOf(q.data, s.id).length > 0).length;
  return (
    <section className="card mb-2 p-2 text-sm" aria-label={t("weather.panel_title")} data-testid="weather-panel">
      <p className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <b>{t("weather.panel_title")}</b>
        <span className="text-mute" data-testid="weather-panel-count">{t("weather.panel_count", { risk: rows.length, covered })}</span>
        <WeatherCredit provider={q.data.provider} />
      </p>
      {rows.length === 0 ? <p className="text-mute" data-testid="weather-panel-clear">{covered === 0 ? t("weather.none_yet") : t("weather.all_clear", { days: q.data.days })}</p> : (
        <ul className="flex max-h-28 flex-wrap gap-1 overflow-auto">
          {rows.slice(0, 60).map((r) => (
            <li key={r.id}>
              <button type="button" className="chip gap-1 border border-late bg-lateBg text-lateInk" data-testid={`weather-site-${r.site_code}`} onClick={() => onOpen(r.id)} aria-label={`${r.site_code}: ${r.risks.map((x) => t(`weather.risk.${x}`)).join(", ")}`}>
                <span className="mono font-semibold">{r.site_code}</span>
                {r.risks.map((x) => { const I = RISK_ICON[x]; return <I key={x} size={11} aria-hidden />; })}
              </button>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 60 && <p className="mt-1 text-xs text-mute">{t("weather.more", { n: rows.length - 60 })}</p>}
    </section>
  );
}
