import { useState } from 'react';
import { Copy, Eye, MapPin, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { googleReverse, useGoogleStatus } from '@/api/mapsGoogle';
import { altReverse, useAltStatus } from '@/api/mapsAlternative';
import { streetViewUrl, type LatLon } from '@/lib/googleMaps';
import { useToast } from './Toast';

/**
 * MAPS-GOOGLE-PROVIDER: click-to-pin. A click on the empty map drops a pin; this card shows the point, its address on request (reverse geocoding, one counted call), the
 * Street View link (no key, no cost) and a copy button for the coordinates. Nothing is saved: to use the point for a site, copy it into the site's location form.
 */
export function MapPinInfo({ pin, onClose }: { pin: LatLon; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const g = useGoogleStatus();
  const alt = useAltStatus();
  const useAlt = alt.features.geocoding;
  const [addr, setAddr] = useState<{ at: string; text: string | null } | null>(null);
  const [err, setErr] = useState(false);
  const at = `${pin.lat.toFixed(6)}, ${pin.lon.toFixed(6)}`;
  const find = async () => {
    setErr(false);
    try { const r = useAlt ? await altReverse(pin) : await googleReverse(pin); setAddr({ at, text: r.results[0]?.label ?? null }); } catch { setErr(true); }
  };
  const shown = addr && addr.at === at ? addr : null;
  return (
    <section className="mb-2 flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm" data-testid="map-pin-info" aria-label={t('googleMaps.pin_title')}>
      <MapPin size={14} aria-hidden /><span className="font-semibold">{t('googleMaps.pin_title')}</span>
      <span dir="ltr" className="tnum" data-testid="map-pin-coords">{at}</span>
      {shown && <span data-testid="map-pin-address">{shown.text ?? t('googleMaps.pin_no_address')}</span>}
      {err && <span role="alert" className="text-lateInk" data-testid="map-pin-error">{t('googleMaps.error')}</span>}
      <span className="ms-auto flex flex-wrap gap-1">
        {(useAlt || g.features.geocoding) && <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="map-pin-address-btn" onClick={() => void find()}><Search size={12} />{t('googleMaps.pin_find_address')}</button>}
        {g.features.street_view && <a className="btn px-2 py-0.5 text-xs" data-testid="map-pin-streetview" href={streetViewUrl(pin)} target="_blank" rel="noopener noreferrer"><Eye size={12} />{t('googleMaps.street_view')}</a>}
        <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="map-pin-copy" onClick={() => { void navigator.clipboard?.writeText(at).then(() => toast(t('googleMaps.pin_copied')), () => undefined); }}><Copy size={12} />{t('googleMaps.pin_copy')}</button>
        <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="map-pin-close" aria-label={t('common.close')} onClick={onClose}><X size={12} /></button>
      </span>
    </section>
  );
}
