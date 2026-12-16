import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMapSettings } from '@/api/mapSettings';
import type { GisCollectionInput } from '@/lib/gis';
import { gisCollect } from '@/api/gis';

/**
 * ISDP-08 mobile field collection: capture the device point (with accuracy) for the chosen
 * site and queue it in the field outbox, online or offline. The server judges the geofence.
 */
export function GisFieldCollect({ siteId, onQueue }: {
  siteId: string | null;
  onQueue: (input: GisCollectionInput) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const cfg = useMapSettings();
  const [kind, setKind] = useState<GisCollectionInput['kind']>('point');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  if (!cfg.gis_enabled || !cfg.gis_field_collection_enabled) return null;

  const capture = () => {
    if (!siteId) { setMsg(t('gis.pick_site_first')); return; }
    if (!navigator.geolocation) { setMsg(t('gis.no_geolocation')); return; }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        void onQueue({
          client_id: crypto.randomUUID(),
          site_id: siteId,
          kind,
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracy_m: p.coords.accuracy ?? null,
          payload: note.trim() ? { note: note.trim() } : {},
          captured_at: new Date(p.timestamp || Date.now()).toISOString(),
        }).then((ok) => {
          setBusy(false);
          setMsg(ok ? t('gis.queued') : t('gis.queue_failed'));
          if (ok) setNote('');
        });
      },
      () => { setBusy(false); setMsg(t('gis.no_geolocation')); },
      { timeout: 8000, maximumAge: 30_000, enableHighAccuracy: true },
    );
  };

  return (
    <section className="card space-y-2 p-4" data-testid="gis-field-collect">
      <h2 className="font-bold">{t('gis.field_title')}</h2>
      <p className="text-sm text-mute">{t('gis.field_note', { radius: cfg.gis_geofence_radius_m })}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">{t('gis.kind')}
          <select className="input mt-1 block" value={kind} onChange={(e) => setKind(e.target.value as GisCollectionInput['kind'])} data-testid="gis-kind">
            {(['point', 'coordinate_correction', 'inspection', 'note', 'photo_note'] as const).map((k) => (
              <option key={k} value={k}>{t(`gis.kind_${k}`)}</option>
            ))}
          </select></label>
        <label className="text-sm">{t('gis.note')}
          <input className="input mt-1 block" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} data-testid="gis-note" /></label>
        <button type="button" className="btn btn-accent px-3 py-1" disabled={busy || !siteId} onClick={capture} data-testid="gis-capture">
          {busy ? t('gis.capturing') : t('gis.capture')}
        </button>
        <button type="button" className="btn px-3 py-1" disabled={busy || !siteId} data-testid="gis-capture-online"
          onClick={() => {
            if (!siteId || !navigator.geolocation) { setMsg(t('gis.no_geolocation')); return; }
            setBusy(true);
            navigator.geolocation.getCurrentPosition(
              (p) => { void gisCollect({ client_id: crypto.randomUUID(), site_id: siteId, kind, latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy_m: p.coords.accuracy ?? null, payload: note.trim() ? { note: note.trim() } : {}, captured_at: new Date(p.timestamp || Date.now()).toISOString() }).then(() => { setBusy(false); setMsg(t('gis.queued')); }).catch(() => { setBusy(false); setMsg(t('gis.queue_failed')); }); },
              () => { setBusy(false); setMsg(t('gis.no_geolocation')); },
              { timeout: 8000, maximumAge: 30_000, enableHighAccuracy: true });
          }}>{t('gis.capture_online')}</button>
      </div>
      {msg && <p role="status" className="text-sm" data-testid="gis-collect-msg">{msg}</p>}
    </section>
  );
}
