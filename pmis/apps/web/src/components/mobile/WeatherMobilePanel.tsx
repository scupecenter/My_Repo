import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import {
  WEATHER_CATALOG_TAB, WEATHER_LABELS, loadWeatherForecast, parseWeatherForecast,
  weatherForecastPath,
  type WeatherCond, type WeatherDay, type WeatherForecast, type WeatherMobileTransport,
  type WeatherMobileView, type WeatherProvider, type WeatherSiteForecast,
} from '../../../connectmobile/src/weather';

/**
 * Connect Mobile weather surface, rendered by the Capacitor app (this web
 * app packaged for iOS/Android) inside Weather settings: the forecast is
 * loaded through the mobile surface's own loader/parser over the shell's
 * authenticated API client, never from a provider host on the phone.
 * While the overlay is OFF the door answers enabled:false and the panel
 * shows the off state with no sites.
 */
const transport: WeatherMobileTransport = {
  get: (path: string) => api.get<unknown>(path),
};

const COND_LABEL: Record<WeatherCond, { en: string; ar: string }> = {
  clear: { en: 'Clear', ar: 'صافٍ' },
  partly: { en: 'Partly cloudy', ar: 'غائم جزئيًا' },
  cloudy: { en: 'Cloudy', ar: 'غائم' },
  fog: { en: 'Fog', ar: 'ضباب' },
  rain: { en: 'Rain', ar: 'مطر' },
  storm: { en: 'Storm', ar: 'عاصفة' },
  snow: { en: 'Snow', ar: 'ثلج' },
  dust: { en: 'Dust', ar: 'غبار' },
};

function DayRow({ day, ar }: { day: WeatherDay; ar: boolean }) {
  return (
    <li className="flex flex-wrap gap-2 text-xs text-mute">
      <span dir="ltr">{day.date}</span>
      <span>{ar ? COND_LABEL[day.cond].ar : COND_LABEL[day.cond].en}</span>
      <span dir="ltr">{day.tmin ?? '—'}° / {day.tmax ?? '—'}°</span>
      <span dir="ltr">{day.rain_mm ?? '—'} mm</span>
      <span dir="ltr">{day.wind_kmh ?? '—'} km/h</span>
    </li>
  );
}

function SiteBlock({ site, ar }: { site: WeatherSiteForecast; ar: boolean }) {
  const provider: WeatherProvider = site.provider;
  return (
    <div className="space-y-1" data-testid={`weather-mobile-site-${site.site_id}`}>
      <p className="text-sm font-semibold" dir="ltr">{site.site_id} · {provider}</p>
      <ul className="space-y-0.5">
        {site.days.map((day) => <DayRow key={day.date} day={day} ar={ar} />)}
      </ul>
    </div>
  );
}

export function WeatherMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const labels = ar ? WEATHER_LABELS.ar : WEATHER_LABELS.en;
  const [extra, setExtra] = useState<WeatherForecast | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const q = useQuery<WeatherMobileView>({
    queryKey: ['weather-mobile-forecast'],
    queryFn: () => loadWeatherForecast(transport, { limit: 200, offset: 0 }),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const view = q.data;
  const sites = [...(view?.forecast.sites ?? []), ...(extra?.sites ?? [])];
  const total = view?.forecast.total ?? 0;
  const hasMore = view !== undefined && view.forecast.enabled && sites.length < total;

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const page = parseWeatherForecast(
        await transport.get(weatherForecastPath({ limit: 200, offset: sites.length })));
      setExtra((prev) => (prev ? { ...page, sites: [...prev.sites, ...page.sites] } : page));
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <section
      className="card space-y-3 p-4"
      data-testid="weather-mobile-panel"
      data-catalog-tab={WEATHER_CATALOG_TAB.tab}
      data-catalog-tab-key={WEATHER_CATALOG_TAB.tab_key}
    >
      <div>
        <h3 className="font-bold">{labels.title}</h3>
        <p className="text-sm text-mute">
          {ar ? WEATHER_CATALOG_TAB.label_ar : WEATHER_CATALOG_TAB.label_en}
        </p>
      </div>
      {q.isError && <p role="alert" className="text-sm text-lateInk">{labels.off}</p>}
      {view && !view.forecast.enabled && <p className="text-sm text-mute">{labels.off}</p>}
      {view?.forecast.enabled && sites.length === 0 && (
        <p className="text-sm text-mute">{labels.off}</p>
      )}
      {sites.map((site) => <SiteBlock key={site.site_id} site={site} ar={ar} />)}
      {hasMore && (
        <button type="button" className="btn" data-testid="weather-mobile-more"
          disabled={loadingMore} onClick={() => void loadMore()}>
          {ar ? 'المزيد' : 'Load more'} ({sites.length}/{total})
        </button>
      )}
      {view && (
        <p className="text-xs text-mute">{ar ? view.credit.ar : view.credit.en}</p>
      )}
    </section>
  );
}
