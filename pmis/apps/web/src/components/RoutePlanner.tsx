import { ArrowDown, ArrowUp, Copy, ExternalLink, Route, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMapSettings } from '@/api/mapSettings';
import { ROUTE_LINK_MAX, moveStop, nearestOrder, routeKm, routeLink, type Stop } from '@/lib/routePlan';
import { useToast } from './Toast';

/** N-081: the stops picked on the map (from a site card or the list), in the order of the visit, with the distance and a map link (Settings > Screens > Map). Nothing is saved. */
export function RoutePlanner({ stops, onChange, regionName }: { stops: Stop[]; onChange: (s: Stop[]) => void; regionName: (id: number) => string }) {
/** N-081: the stops picked on the map (from a site card or the list), in the order of the visit, with the distance and a map link (Settings > Screens > Map). The road route button consumes the enabled alternative provider (migration 9994) or Google, drawing the overview line on the map. Nothing is saved. */
export function RoutePlanner({ stops, onChange, regionName, onLine }: { stops: Stop[]; onChange: (s: Stop[]) => void; regionName: (id: number) => string; onLine?: (l: LatLon[]) => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const cfg = useMapSettings();
  const ar = i18n.language.startsWith('ar');
  if (stops.length === 0) return <p className="mb-2 text-xs text-mute" data-testid="route-hint"><Route size={12} className="me-1 inline" aria-hidden />{t('route.hint')}</p>;
  const link = routeLink(stops, cfg.route_link_url ?? '');
  const dist = routeKm(stops);
  const noXY = stops.filter((s) => s.latitude === null || s.longitude === null).length;
  return (
    <section className="mb-2 rounded border border-line p-2 text-sm" data-testid="route-planner" aria-label={t('route.title')}>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h3 className="font-semibold"><Route size={14} className="me-1 inline" aria-hidden />{t('route.title')}</h3>
        <span className="text-mute" data-testid="route-summary">{t('route.summary', { n: stops.length, km: dist.toFixed(1) })}</span>
        <span className="ms-auto flex flex-wrap gap-1">
          <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="route-nearest" disabled={stops.length < 3} title={t('route.nearest_hint')} onClick={() => onChange(nearestOrder(stops))}>{t('route.nearest')}</button>
          {link
            ? <a className="btn btn-primary px-2 py-0.5 text-xs" data-testid="route-open" href={link} target="_blank" rel="noopener noreferrer" title={t('route.open_hint')}><ExternalLink size={12} />{t('route.open')}</a>
            : <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="route-open" disabled title={t('route.need_two')}><ExternalLink size={12} />{t('route.open')}</button>}
          <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="route-copy" disabled={!link} onClick={() => { if (link) void navigator.clipboard?.writeText(link).then(() => toast(t('route.copied'))); }}><Copy size={12} />{t('route.copy')}</button>
          <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="route-clear" onClick={() => onChange([])}>{t('route.clear')}</button>
        </span>
      </div>
      <ol className="space-y-0.5" data-testid="route-stops">
        {stops.map((s, i) => (
          <li key={s.id} className="flex items-center gap-2" data-testid={`route-stop-${s.site_code}`}>
            <span className="tnum w-5 text-mute">{i + 1}</span>
            <span className="mono font-semibold">{s.site_code}</span>
            <span className="min-w-0 flex-1 truncate">{(ar && s.name_ar) || s.name} <span className="text-mute">· {regionName(s.region_id)}</span></span>
            <button type="button" className="btn px-1 py-0.5" aria-label={t('route.up')} disabled={i === 0} data-testid={`route-up-${s.site_code}`} onClick={() => onChange(moveStop(stops, i, -1))}><ArrowUp size={12} /></button>
            <button type="button" className="btn px-1 py-0.5" aria-label={t('route.down')} disabled={i === stops.length - 1} data-testid={`route-down-${s.site_code}`} onClick={() => onChange(moveStop(stops, i, 1))}><ArrowDown size={12} /></button>
            <button type="button" className="btn px-1 py-0.5" aria-label={t('route.remove')} data-testid={`route-remove-${s.site_code}`} onClick={() => onChange(stops.filter((x) => x.id !== s.id))}><X size={12} /></button>
          </li>
        ))}
      </ol>
      {noXY > 0 && <p className="mt-1 text-xs text-warn" data-testid="route-no-xy">{t('route.no_coords', { count: noXY })}</p>}
      {stops.length > ROUTE_LINK_MAX && <p className="mt-1 text-xs text-mute" data-testid="route-max">{t('route.max', { n: ROUTE_LINK_MAX })}</p>}
    </section>
  );
}
