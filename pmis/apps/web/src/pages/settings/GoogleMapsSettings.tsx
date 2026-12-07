import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useGoogleUsage } from '@/api/mapsGoogle';
import type { UiMap } from '@/api/mapSettings';
import { GOOGLE_SEED } from '@/api/uiFeatures';
import { GOOGLE_FREE_CAPS, usagePercent } from '@/lib/googleMaps';
import { FieldErr } from './Calendar';

type G = NonNullable<UiMap['google']>;
const FEATURES = ['geocoding', 'places', 'routing', 'road_tiles', 'satellite', 'street_view', 'click_pin'] as const;
const CAPS = [
  { key: 'cap_geocoding', use: 'geocoding', free: GOOGLE_FREE_CAPS.geocoding },
  { key: 'cap_places', use: 'places', free: GOOGLE_FREE_CAPS.places },
  { key: 'cap_routes', use: 'routes', free: GOOGLE_FREE_CAPS.routes },
  { key: 'cap_tiles', use: 'tiles', free: GOOGLE_FREE_CAPS.tiles },
] as const;
const PRICING = 'https://developers.google.com/maps/billing-and-pricing/pricing';

/** True when the Google block has a value the database would refuse (so Save stays off). */
export function googleBad(g: G): boolean {
  const caps = CAPS.some((c) => !Number.isInteger(g[c.key]) || g[c.key] < 0 || g[c.key] > 999999999);
  return caps || !Number.isInteger(g.alert_percent) || g.alert_percent < 1 || g.alert_percent > 100 || (g.region !== '' && !/^[A-Za-z]{2}$/.test(g.region));
}

/**
 * Settings > Screens > Map > Google Maps (MAPS-GOOGLE-PROVIDER, migration 8900): Google Maps as a second provider beside the local OpenStreetMap tiles. Both can be on at the same
 * time; the map screen lets the person pick the base. Off by default. The API key is NOT entered here: the owner puts it in the server environment (GOOGLE_MAPS_API_KEY) through a
 * private link, so it is never in the app, the database or a browser. Part of the same guarded setting as the rest of the map section (one reason, one audit row).
 */
export function GoogleMapsSettings({ v, setV, can, errs }: { v: UiMap; setV: (m: UiMap) => void; can: boolean; errs: Record<string, string> }) {
  const { t } = useTranslation();
  const g: G = { ...GOOGLE_SEED, ...v.google };
  const set = (patch: Partial<G>) => setV({ ...v, google: { ...g, ...patch } });
  const usage = useGoogleUsage(can);
  const num = (k: (typeof CAPS)[number]['key'] | 'alert_percent', label: string, max: number) => (
    <label className="block text-sm" key={k}>
      <span className="font-semibold">{label}</span>
      <input type="number" min={k === 'alert_percent' ? 1 : 0} max={max} className="input mt-1 w-40" disabled={!can} data-testid={`google-${k}`} value={g[k] < 0 ? '' : g[k]}
        onChange={(e) => set({ [k]: e.target.value === '' ? -1 : Math.floor(Number(e.target.value)) } as Partial<G>)} />
      <FieldErr errs={errs} path={`/sections/map/google/${k}`} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="google-maps-settings" aria-label={t('googleMaps.title')}>
      <div><h2 className="font-bold">{t('googleMaps.title')}</h2><p className="text-sm text-mute">{t('googleMaps.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="google-enabled" checked={g.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        {t('googleMaps.enabled')}
      </label>
      <p className="text-sm" data-testid="google-key-status">
        <span className="font-semibold">{t('googleMaps.key_title')}: </span>
        {usage.data ? (usage.data.key_configured ? t('googleMaps.key_set') : t('googleMaps.key_missing')) : t('googleMaps.key_unknown')}
      </p>
      <p className="text-xs text-mute">{t('googleMaps.key_how')}</p>
      {g.enabled && (
        <>
          <label className="block text-sm">
            <span className="font-semibold">{t('googleMaps.default_provider')}</span>
            <select className="input mt-1 w-60" disabled={!can} data-testid="google-default-provider" value={g.default_provider} onChange={(e) => set({ default_provider: e.target.value as G['default_provider'] })}>
              <option value="osm">{t('googleMaps.provider_osm')}</option>
              <option value="google">{t('googleMaps.provider_google')}</option>
            </select>
            <span className="block text-xs text-mute">{t('googleMaps.default_provider_note')}</span>
          </label>
          <fieldset className="space-y-1" data-testid="google-features">
            <legend className="text-sm font-semibold">{t('googleMaps.features')}</legend>
            {FEATURES.map((f) => (
              <label key={f} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" disabled={!can} data-testid={`google-f-${f}`} checked={g[f]} onChange={(e) => set({ [f]: e.target.checked } as Partial<G>)} />
                <span><span className="font-medium">{t(`googleMaps.f_${f}`)}</span><span className="block text-xs text-mute">{t(`googleMaps.f_${f}_note`)}</span></span>
              </label>
            ))}
          </fieldset>
          <label className="block text-sm">
            <span className="font-semibold">{t('googleMaps.region')}</span>
            <input type="text" dir="ltr" maxLength={2} className="input mt-1 w-24 uppercase" disabled={!can} data-testid="google-region" placeholder="LY" value={g.region} onChange={(e) => set({ region: e.target.value.trim().toUpperCase() })} />
            <span className="block text-xs text-mute">{t('googleMaps.region_note')}</span>
            <FieldErr errs={errs} path="/sections/map/google/region" />
          </label>
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t('googleMaps.budget')}</legend>
            <label className="block text-sm">
              <span className="font-semibold">{t('googleMaps.tier')}</span>
              <select className="input mt-1 w-60" disabled={!can} data-testid="google-tier" value={g.tier} onChange={(e) => set({ tier: e.target.value as G['tier'] })}>
                <option value="free">{t('googleMaps.tier_free')}</option>
                <option value="paid">{t('googleMaps.tier_paid')}</option>
              </select>
              <span className="block text-xs text-mute" data-testid="google-tier-note">{g.tier === 'free' ? t('googleMaps.tier_free_note') : t('googleMaps.tier_paid_note')}</span>
            </label>
            <div className="flex flex-wrap gap-4">
              {CAPS.map((c) => num(c.key, `${t(`googleMaps.cap_${c.use}`)} (${t('googleMaps.free_cap', { n: c.free.toLocaleString('en-US') })})`, 999999999))}
              {num('alert_percent', t('googleMaps.alert_percent'), 100)}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled={!can} data-testid="google-hard-stop" checked={g.hard_stop} onChange={(e) => set({ hard_stop: e.target.checked })} />
              {t('googleMaps.hard_stop')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled={!can} data-testid="google-persist-usage" checked={g.persist_usage} onChange={(e) => set({ persist_usage: e.target.checked })} />
              {t('googleMaps.persist_usage')}
            </label>
            <p className="text-xs text-mute">{t('googleMaps.caps_note')}</p>
          </fieldset>
          {usage.data && (
            <div data-testid="google-usage" className="text-sm">
              <h3 className="font-semibold">{t('googleMaps.usage_title', { month: usage.data.month })}</h3>
              <ul className="space-y-1">
                {CAPS.map((c) => { const u = usage.data!.usage[c.use]; const pc = usagePercent(u.used, u.cap); return (
                  <li key={c.use} data-testid={`google-usage-${c.use}`} className="flex flex-wrap items-center gap-2">
                    <span className="w-44">{t(`googleMaps.cap_${c.use}`)}</span>
                    <span className="tnum">{u.used}{u.cap > 0 ? ` / ${u.cap}` : ''}</span>
                    {u.cap > 0 && <progress className="h-2 w-32" max={100} value={pc} aria-label={`${pc}%`} />}
                    {u.reached ? <span className="chip bg-lateBg text-lateInk" data-testid={`google-usage-${c.use}-flag`}>{t('googleMaps.cap_reached')}</span>
                      : u.alert ? <span className="chip bg-waitBg text-waitInk" data-testid={`google-usage-${c.use}-flag`}>{t('googleMaps.cap_alert')}</span> : null}
                  </li>
                ); })}
              </ul>
              <p className="text-xs text-mute">{t('googleMaps.usage_note')}</p>
            </div>
          )}
          <div className="rounded border border-line p-2 text-xs text-mute" data-testid="google-pricing">
            <p className="font-semibold text-ink">{t('googleMaps.pricing_title')}</p>
            <p>{t('googleMaps.pricing_body')}</p>
            <a className="inline-flex items-center gap-1 underline" href={PRICING} target="_blank" rel="noopener noreferrer">{t('googleMaps.pricing_link')}<ExternalLink size={12} aria-hidden /></a>
          </div>
        </>
      )}
    </section>
  );
}
