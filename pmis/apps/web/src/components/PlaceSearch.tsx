import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { googleGeocode, googlePlace, googleSuggest, useGoogleStatus, type GoogleSuggestion } from '@/api/mapsGoogle';
import { altGeocode, altPlace, altSuggest, useAltStatus } from '@/api/mapsAlternative';
import { newSessionToken, type LatLon } from '@/lib/googleMaps';

interface FoundPlace extends LatLon { label: string }

/**
 * Find an address or a place and hand the point back. The enabled alternative provider
 * (migration 9994) serves the search when its geocoding is on; otherwise Google Maps does
 * (suggestions while typing, one billed session per search; or the plain address search
 * when only geocoding is on). No silent fall-back: a failing chosen provider shows an
 * error. The caller decides what to fill; this component saves nothing. Hidden when no
 * search feature is on.
 */
export function PlaceSearch({ onFound, near, testid = 'place-search' }: { onFound: (p: FoundPlace) => void; near?: LatLon; testid?: string }) {
  const { t } = useTranslation();
  const g = useGoogleStatus();
  const alt = useAltStatus();
  const useAlt = alt.features.geocoding;
  const [q, setQ] = useState('');
  const [sugg, setSugg] = useState<GoogleSuggestion[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const session = useRef<string>(newSessionToken());
  const seq = useRef(0);
  const places = useAlt ? alt.features.places : g.features.places;
  const geocoding = useAlt || g.features.geocoding;
  // suggestions apply only while a search can run; derived below so nothing has to be reset in the effect
  const shown = places && q.trim().length >= 3 ? sugg : [];
  useEffect(() => {
    if (!places || q.trim().length < 3) return;
    const n = ++seq.current;
    const h = setTimeout(() => {
      (useAlt ? altSuggest(q.trim()) : googleSuggest(q.trim(), session.current, near)).then((r) => { if (n === seq.current) setSugg(r.results); }, () => { if (n === seq.current) { setSugg([]); setMsg(t('googleMaps.error')); } });
    }, 400);
    return () => clearTimeout(h);
  }, [q, places, useAlt, near?.lat, near?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!places && !geocoding) return null;
  const choose = async (s: GoogleSuggestion) => {
    setMsg(null);
    try {
      const d = useAlt ? await altPlace(s.place_id) : await googlePlace(s.place_id, session.current);
      session.current = newSessionToken(); // the details call ends the billed session
      setSugg([]); setQ(d.label);
      onFound({ lat: d.lat, lon: d.lon, label: d.label });
    } catch { setMsg(t('googleMaps.error')); }
  };
  const search = async () => {
    setMsg(null);
    try {
      const r = useAlt ? await altGeocode(q.trim()) : await googleGeocode(q.trim());
      const f = r.results[0];
      if (!f) { setMsg(t('googleMaps.no_match')); return; }
      onFound({ lat: f.lat, lon: f.lon, label: f.label });
    } catch { setMsg(t('googleMaps.error')); }
  };
  return (
    <div className="relative flex flex-col gap-1" data-testid={testid}>
      <span className="text-mute">{t('googleMaps.find_label')}</span>
      <div className="flex gap-1">
        <input className="input flex-1" data-testid={`${testid}-input`} value={q} maxLength={200} onChange={(e) => { setQ(e.target.value); setMsg(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (geocoding && q.trim().length >= 3) void search(); } }} aria-label={t('googleMaps.find_label')} placeholder={t('googleMaps.find_placeholder')} />
        {geocoding && <button type="button" className="btn" data-testid={`${testid}-go`} disabled={q.trim().length < 3} onClick={() => void search()}><Search size={14} />{t('googleMaps.find_go')}</button>}
      </div>
      {shown.length > 0 && (
        <ul className="absolute start-0 top-full z-20 mt-1 max-h-56 w-full overflow-auto rounded border border-line bg-white text-ink shadow" role="listbox" data-testid={`${testid}-list`}>
          {shown.map((s) => <li key={s.place_id} role="option" aria-selected={false}><button type="button" className="block w-full px-2 py-1 text-start hover:bg-lockBg" data-testid={`${testid}-opt`} onClick={() => void choose(s)}>{s.label}</button></li>)}
        </ul>
      )}
      {msg && <span role="alert" className="text-xs text-lateInk" data-testid={`${testid}-msg`}>{msg}</span>}
      <span className="text-xs text-mute">{t('googleMaps.find_note')}{useAlt && alt.provider_name ? <> · <span data-testid={`${testid}-provider`}>{alt.provider_name}</span></> : null}</span>
    </div>
  );
}
