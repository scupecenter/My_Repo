import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { QueryFallback } from '@/components/States';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { MAP_SEED, type UiMap } from '@/api/mapSettings';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldAria } from '@/lib/fields';
import { isSafeTileTemplate } from '@/lib/tileMap';
import { CoordsCheck } from '@/components/CoordsCheck';
import { FieldErr } from './Calendar';
import { Select } from '@/components/ui/Select';
import { MapsProvidersSettings } from './MapsProvidersSettings';
import { GoogleMapsSettings, googleBad } from './GoogleMapsSettings';
import { AlternativeMapsSettings } from './AlternativeMapsSettings';

const ZOOMS: { key: 'min_zoom' | 'max_zoom' | 'default_zoom'; min: number; max: number }[] = [
  { key: 'min_zoom', min: 0, max: 19 }, { key: 'max_zoom', min: 0, max: 19 }, { key: 'default_zoom', min: 0, max: 19 },
];

/**
 * Administration > Settings > Screens > Map: the site map on real tiles. OFF by default. The tile address is a path on this server only (the tiles are served by the
 * customer's own server, see docs/ops/map-tiles.md), so no other host is ever contacted and the security policy of the pages is unchanged. Empty: the outline map stays.
 * Google and the other providers live in the providers section above (central catalogue + intfw_connections):
 * config, sealed secret, test and activation there; tiles/geocoding go through this server only. Saved with a reason, If-Match and an audit row, like the other interface features (ui.features, section map).
 */
export function MapSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiMap | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="map-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const saved = q.data.sections as Partial<UiFeatures>;
  const v: UiMap = f ?? { ...MAP_SEED, ...saved.map };
  const googleBad = false;
  const urlBad = v.tile_source === 'self_hosted' && !isSafeTileTemplate(v.tile_url);
  const rl = v.route_link_url ?? '';
  const routeBad = rl !== '' && (!/^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~%/{}?=&,+:@!-]*)?$/.test(rl) || !rl.includes('{points}'));
  const zoomBad = v.max_zoom < v.min_zoom;
  return (
    <div className="space-y-4" data-testid="page-map-settings">
      <CoordsCheck />
      <MapsProvidersSettings can={can} />
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('maps.title')}</h2><p className="text-sm text-mute">{t('maps.note')}</p></div>
        <SaveModelNote model="button" />
        <SwitchRow label={t('maps.enabled')} checked={v.enabled} disabled={!can} testid="maps-enabled" def={MAP_SEED.enabled} onChange={(on) => setF({ ...v, enabled: on })} />
        <label className="block text-sm">
          <span className="font-semibold">{t('maps.tile_source')}</span>
          <Select className="input mt-1" disabled={!can} data-testid="maps-tile-source" value={v.tile_source} onChange={(e) => setF({ ...v, tile_source: e.target.value as UiMap['tile_source'] })} {...fieldAria(errs, '/sections/map/tile_source')}>
            <option value="self_hosted">{t('maps.tile_source_self')}</option>
            <option value="google">{t('maps.tile_source_google')}</option>
          </Select>
          <span className="block text-xs text-mute">{t('maps.tile_source_note')}</span>
          <FieldErr errs={errs} path="/sections/map/tile_source" />
        </label>
        {v.tile_source === 'self_hosted' ? (
          <label className="block text-sm">
            <span className="font-semibold">{t('maps.tile_url')}</span>
            <input type="text" dir="ltr" className="input mt-1 w-full max-w-xl" disabled={!can} maxLength={200} data-testid="maps-tile-url" value={v.tile_url}
              onChange={(e) => setF({ ...v, tile_url: e.target.value.trim() })}  {...fieldAria(errs, '/sections/map/tile_url')}/>
            <span className="block text-xs text-mute">{t('maps.tile_url_note')}</span>
            {urlBad && <span role="alert" className="block text-xs text-lateInk" data-testid="maps-tile-url-bad">{t('maps.tile_url_bad')}</span>}
            <FieldErr errs={errs} path="/sections/map/tile_url" />
          </label>
        ) : (
          <p className="text-sm text-mute" data-testid="maps-tile-google-note">{t('maps.tile_google_note')}</p>
        )}
        <div className="flex flex-wrap gap-4">
          {ZOOMS.map((z) => (
            <label key={z.key} className="block text-sm">
              <span className="font-semibold">{t(`maps.${z.key}`)}</span>
              <input type="number" className="input mt-1 w-24" disabled={!can} min={z.min} max={z.max} data-testid={`maps-${z.key}`} value={v[z.key]} onChange={(e) => setF({ ...v, [z.key]: Number(e.target.value) })}  {...fieldAria(errs, `/sections/map/${z.key}`)}/>
              <FieldErr errs={errs} path={`/sections/map/${z.key}`} />
            </label>
          ))}
        </div>
        {zoomBad && <p role="alert" className="text-xs text-lateInk" data-testid="maps-zoom-bad">{t('maps.zoom_bad')}</p>}
        <div className="flex flex-wrap gap-4">
          <label className="block text-sm"><span className="font-semibold">{t('maps.center_lat')}</span>
            <input type="number" step="0.0001" className="input mt-1 w-32" disabled={!can} min={-85} max={85} data-testid="maps-center-lat" value={v.center_lat} onChange={(e) => setF({ ...v, center_lat: Number(e.target.value) })}  {...fieldAria(errs, '/sections/map/center_lat')}/>
            <FieldErr errs={errs} path="/sections/map/center_lat" /></label>
          <label className="block text-sm"><span className="font-semibold">{t('maps.center_lon')}</span>
            <input type="number" step="0.0001" className="input mt-1 w-32" disabled={!can} min={-180} max={180} data-testid="maps-center-lon" value={v.center_lon} onChange={(e) => setF({ ...v, center_lon: Number(e.target.value) })}  {...fieldAria(errs, '/sections/map/center_lon')}/>
            <FieldErr errs={errs} path="/sections/map/center_lon" /></label>
        </div>
        <label className="block text-sm">
          <span className="font-semibold">{t('maps.attribution')}</span>
          <input type="text" className="input mt-1 w-full max-w-xl" disabled={!can} maxLength={200} data-testid="maps-attribution" value={v.attribution} onChange={(e) => setF({ ...v, attribution: e.target.value })}  {...fieldAria(errs, '/sections/map/attribution')}/>
          <span className="block text-xs text-mute">{t('maps.attribution_note')}</span>
          <FieldErr errs={errs} path="/sections/map/attribution" />
        </label>
        <div className="space-y-3 border-t border-line pt-3" data-testid="maps-gis">
          <div><h3 className="font-bold">{t('gis.settings_title')}</h3><p className="text-sm text-mute">{t('gis.settings_note')}</p></div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid="gis-enabled" checked={v.gis_enabled} onChange={(e) => setF({ ...v, gis_enabled: e.target.checked })} />
            {t('gis.enabled')}
          </label>
          <label className="block text-sm">
            <span className="font-semibold">{t('gis.provider')}</span>
            <Select className="input mt-1" disabled={!can} data-testid="gis-provider" value={v.gis_provider} onChange={(e) => setF({ ...v, gis_provider: e.target.value as UiMap['gis_provider'] })} {...fieldAria(errs, '/sections/map/gis_provider')}>
              <option value="osm">{t('gis.provider_osm')}</option>
              <option value="google">{t('gis.provider_google')}</option>
            </Select>
            <span className="block text-xs text-mute">{t('gis.provider_note')}</span>
            <FieldErr errs={errs} path="/sections/map/gis_provider" />
          </label>
          <div className="flex flex-wrap gap-4">
            {([['gis_geofence_radius_m', 10, 100000], ['gis_cluster_radius_px', 0, 200], ['gis_max_accuracy_m', 1, 10000], ['gis_route_max_stops', 1, 200]] as const).map(([k, min, max]) => (
              <label key={k} className="block text-sm"><span className="font-semibold">{t(`gis.${k}`)}</span>
                <input type="number" className="input mt-1 w-28" disabled={!can} min={min} max={max} data-testid={`gis-${k}`} value={v[k]}
                  onChange={(e) => setF({ ...v, [k]: Number(e.target.value) })}  {...fieldAria(errs, `/sections/map/${k}`)}/>
                <FieldErr errs={errs} path={`/sections/map/${k}`} /></label>
            ))}
          </div>
          <div className="flex flex-wrap gap-4">
            {(['gis_field_collection_enabled', 'gis_offline_enabled', 'gis_require_geofence', 'gis_notify_on_collection', 'gis_ai_draft_enabled'] as const).map((k) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="checkbox" disabled={!can} data-testid={`gis-${k}`} checked={v[k]} onChange={(e) => setF({ ...v, [k]: e.target.checked })} />
                {t(`gis.${k}`)}
              </label>
            ))}
          </div>
          <label className="block text-sm">
            <span className="font-semibold">{t('gis.layers_visible')}</span>
            <input type="text" dir="ltr" className="input mt-1 w-full max-w-xl" disabled={!can} maxLength={300} data-testid="gis-layers-visible"
              value={v.gis_layers_visible.join(', ')}
              onChange={(e) => setF({ ...v, gis_layers_visible: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })}  {...fieldAria(errs, '/sections/map/gis_layers_visible')}/>
            <span className="block text-xs text-mute">{t('gis.layers_visible_note')}</span>
            <FieldErr errs={errs} path="/sections/map/gis_layers_visible" />
          </label>
        </div>
        <div className="space-y-3 border-t border-line pt-3" data-testid="maps-weather">
          <div><h3 className="font-bold">{t('maps.weather_title')}</h3><p className="text-sm text-mute">{t('maps.weather_note')}</p></div>
          <label className="block text-sm">
            <span className="font-semibold">{t('maps.weather_mode')}</span>
            <Select className="input mt-1" disabled={!can} data-testid="maps-weather-mode" value={v.weather_mode} onChange={(e) => setF({ ...v, weather_mode: e.target.value as UiMap['weather_mode'] })} {...fieldAria(errs, '/sections/map/weather_mode')}>
              <option value="off">{t('maps.weather_mode_off')}</option>
              <option value="manual">{t('maps.weather_mode_manual')}</option>
              <option value="forecast">{t('maps.weather_mode_forecast')}</option>
            </Select>
            <FieldErr errs={errs} path="/sections/map/weather_mode" />
          </label>
          {v.weather_mode === 'manual' && (
            <div className="flex flex-wrap gap-4">
              <label className="block text-sm">
                <span className="font-semibold">{t('maps.weather_note_en')}</span>
                <textarea className="input mt-1 w-full max-w-xl" rows={2} disabled={!can} maxLength={500} data-testid="maps-weather-note-en" value={v.weather_note_en} onChange={(e) => setF({ ...v, weather_note_en: e.target.value })}  {...fieldAria(errs, '/sections/map/weather_note_en')}/>
                <FieldErr errs={errs} path="/sections/map/weather_note_en" />
              </label>
              <label className="block text-sm">
                <span className="font-semibold">{t('maps.weather_note_ar')}</span>
                <textarea className="input mt-1 w-full max-w-xl" rows={2} dir="rtl" disabled={!can} maxLength={500} data-testid="maps-weather-note-ar" value={v.weather_note_ar} onChange={(e) => setF({ ...v, weather_note_ar: e.target.value })}  {...fieldAria(errs, '/sections/map/weather_note_ar')}/>
                <FieldErr errs={errs} path="/sections/map/weather_note_ar" />
              </label>
            </div>
          )}
          {v.weather_mode === 'forecast' && <p className="text-sm text-mute" data-testid="maps-weather-external">{t('maps.weather_external')}</p>}
        </div>
        <label className="block text-sm">
          <span className="font-semibold">{t('maps.route_link')}</span>
          <input type="text" dir="ltr" className="input mt-1 w-full max-w-xl" disabled={!can} maxLength={200} data-testid="maps-route-link" value={v.route_link_url ?? ''} onChange={(e) => setF({ ...v, route_link_url: e.target.value })}  {...fieldAria(errs, '/sections/map/route_link_url')}/>
          <span className="block text-xs text-mute">{t('maps.route_link_note')}</span>
          {routeBad && <span role="alert" className="block text-xs text-lateInk" data-testid="maps-route-link-bad">{t('maps.route_link_bad')}</span>}
          <FieldErr errs={errs} path="/sections/map/route_link_url" />
        </label>
      </section>
      <GoogleMapsSettings v={v} setV={setF} can={can} errs={errs} />
      <section className="card space-y-3 p-4"><AlternativeMapsSettings can={can} /></section>
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="maps-save" data-sui-save="" disabled={!f || urlBad || zoomBad || routeBad} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="maps-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="maps-read-only">{t('tstd.settings_read_only')}</p>}
      <UnsavedGuard scope="settings" dirty={!!f && !urlBad && !zoomBad && !routeBad} needsReason label={t('ui.guard_settings')} onSave={async (reason) => {
        if (urlBad || zoomBad || routeBad || !f) return false;
        return new Promise<boolean>((res) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, map: v }, reason, version: q.data.version }, { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }));
      }} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="maps-dialog" title={t('maps.title')} busy={save.isPending}
          error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={async (reason) => {
            if (f) save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, map: v }, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } });
            else { toast(t('settings.audited')); setOpen(false); }
          }} />
      )}
    </div>
  );
}
