import { useEffect, useState } from 'react';
import { Navigation } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { googleRoute, useGoogleStatus } from '@/api/mapsGoogle';
import { altRoute, useAltStatus } from '@/api/mapsAlternative';
import { decodePolyline, type LatLon } from '@/lib/googleMaps';
import type { Stop } from '@/lib/routePlan';

/**
 * The road route of the planned stops, asked through this server. The enabled alternative
 * provider (migration 9994, OSRM-compatible) serves it when its routing is on and its
 * overview geometry is drawn as the road line; otherwise the Google Routes API does
 * (Settings > Screens > Map, feature "road routing"). No silent fall-back between them.
 * Shown only when a routing feature is on. Nothing is saved; the distance and time are
 * shown next to the straight-line figure.
 */
export function GoogleRoute({ stops, onLine }: { stops: Stop[]; onLine: (l: LatLon[]) => void }) {
  const { t } = useTranslation();
  const g = useGoogleStatus();
  const alt = useAltStatus();
  const useAlt = alt.features.routing;
  const pts = stops.filter((s) => s.latitude !== null && s.longitude !== null).map((s) => ({ lat: s.latitude as number, lon: s.longitude as number }));
  const key = pts.map((p) => `${p.lat},${p.lon}`).join(';');
  const [res, setRes] = useState<{ km: number; min: number | null } | { none: true } | null>(null);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  // a changed set of stops makes the earlier answer stale: reset it during render (the setState-during-render pattern), clear the drawn line in an effect
  const [prevKey, setPrevKey] = useState(key);
  if (prevKey !== key) { setPrevKey(key); setRes(null); setErr(false); }
  useEffect(() => { onLine([]); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if ((!useAlt && !g.features.routing) || pts.length < 2 || pts.length > 27) return null;
  const run = async () => {
    setBusy(true); setErr(false);
    try {
      if (useAlt) {
        const r = await altRoute(pts);
        if (!r.found || r.distance_m === undefined) { setRes({ none: true }); onLine([]); }
        else { setRes({ km: r.distance_m / 1000, min: r.duration_s === undefined ? null : Math.round(r.duration_s / 60) }); onLine(r.geometry ?? []); }
      } else {
        const r = await googleRoute(pts);
        if (!r.found || r.distance_m === undefined) { setRes({ none: true }); onLine([]); }
        else { setRes({ km: r.distance_m / 1000, min: r.duration_s === undefined ? null : Math.round(r.duration_s / 60) }); onLine(decodePolyline(r.polyline ?? '')); }
      }
    } catch { setErr(true); onLine([]); }
    setBusy(false);
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2" data-testid="google-route" data-provider={useAlt ? 'alternative' : 'google'}>
      <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="google-route-run" disabled={busy} onClick={() => void run()} title={t('googleMaps.route_hint')}><Navigation size={12} />{t('googleMaps.route_run')}</button>
      {res && 'km' in res && <span className="text-mute" data-testid="google-route-result">{t('googleMaps.route_result', { km: res.km.toFixed(1), min: res.min ?? '?' })}{useAlt && alt.provider_name ? <> · <span data-testid="google-route-provider">{alt.provider_name}</span></> : null}</span>}
      {res && 'none' in res && <span className="text-mute" data-testid="google-route-none">{t('googleMaps.route_none')}</span>}
      {err && <span role="alert" className="text-lateInk" data-testid="google-route-error">{t('googleMaps.error')}</span>}
    </span>
  );
}
