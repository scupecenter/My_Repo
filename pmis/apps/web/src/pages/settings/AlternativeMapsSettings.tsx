import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ALT_OFF, useAltProvider, useSaveAltProvider, useTestAltProvider, type AltProviderCfg } from '@/api/mapsAlternative';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * Settings > Screens > Map, alternative provider (migration 9994): one generic
 * provider for geocoding, places, routes and tiles next to OSM/self-hosted and
 * Google. The admin enters https service addresses and an optional key (write-only,
 * sealed on the server, never returned), tests the connection, then enables it.
 * Saving needs a reason and If-Match; clear deletes the whole configuration.
 */
export function AlternativeMapsSettings({ can }: { can: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAltProvider(), save = useSaveAltProvider(), test = useTestAltProvider();
  const saved: AltProviderCfg = { ...ALT_OFF, ...(q.data ?? {}) };
  const [f, setF] = useState<AltProviderCfg | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const v = f ?? saved;
  const dirty = f !== null || keyInput.trim() !== '' || clearKey;
  const urlBad = [v.geocode_base_url, v.route_base_url].some((u) => u !== '' && !/^https:\/\/[^\s]+$/.test(u))
    || (v.tile_url_template !== '' && (!/^https:\/\/[^\s]+$/.test(v.tile_url_template) || !v.tile_url_template.includes('{z}') || !v.tile_url_template.includes('{x}') || !v.tile_url_template.includes('{y}')));
  const needsAddress = v.enabled && v.geocode_base_url === '' && v.route_base_url === '' && v.tile_url_template === '';
  const bad = urlBad || needsAddress || !Number.isInteger(v.cap_monthly) || v.cap_monthly < 0 || v.cap_monthly > 10000000;
  const field = (label: string, testid: string, value: string, onChange: (x: string) => void, placeholder = '', opts: { trim?: boolean; dir?: string; max?: number } = {}) => (
    <label className="block text-sm">
      <span className="font-semibold">{label}</span>
      <input type="text" dir={opts.dir ?? 'ltr'} className="input mt-1 w-full max-w-xl" disabled={!can} maxLength={opts.max ?? 500} placeholder={placeholder}
        data-testid={testid} value={value} onChange={(e) => onChange(opts.trim === false ? e.target.value : e.target.value.trim())} />
    </label>
  );
  return (
    <div className="space-y-3 border-t border-line pt-3" data-testid="maps-alternative">
      <div><h3 className="font-bold">{t('maps.alt_title')}</h3><p className="text-sm text-mute">{t('maps.alt_note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="maps-alt-enabled" checked={v.enabled}
          onChange={(e) => setF({ ...v, enabled: e.target.checked })} />
        {t('maps.alt_enabled')}
      </label>
      {field(t('maps.alt_name'), 'maps-alt-name', v.provider_name, (x) => setF({ ...v, provider_name: x }), '', { trim: false, dir: 'auto', max: 100 })}
      {field(t('maps.alt_geocode_url'), 'maps-alt-geocode-url', v.geocode_base_url, (x) => setF({ ...v, geocode_base_url: x }), 'https://nominatim.example.com')}
      {field(t('maps.alt_route_url'), 'maps-alt-route-url', v.route_base_url, (x) => setF({ ...v, route_base_url: x }), 'https://router.example.com')}
      {field(t('maps.alt_tile_url'), 'maps-alt-tile-url', v.tile_url_template, (x) => setF({ ...v, tile_url_template: x }), 'https://tiles.example.com/{z}/{x}/{y}.png')}
      {urlBad && <p role="alert" className="text-xs text-lateInk" data-testid="maps-alt-url-bad">{t('maps.alt_url_bad')}</p>}
      {needsAddress && <p role="alert" className="text-xs text-lateInk" data-testid="maps-alt-needs-address">{t('maps.alt_needs_address')}</p>}
      <div className="flex flex-wrap items-end gap-4">
        <label className="block text-sm"><span className="font-semibold">{t('maps.alt_cap')}</span>
          <input type="number" className="input mt-1 w-32" disabled={!can} min={0} max={10000000} data-testid="maps-alt-cap"
            value={v.cap_monthly} onChange={(e) => setF({ ...v, cap_monthly: Number(e.target.value) })} /></label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="maps-alt-hard-stop" checked={v.hard_stop}
            onChange={(e) => setF({ ...v, hard_stop: e.target.checked })} />
          {t('maps.alt_hard_stop')}
        </label>
        <span className="text-sm text-mute" data-testid="maps-alt-usage">{t('maps.alt_usage', { used: saved.used_this_month, cap: saved.cap_monthly })}</span>
      </div>
      <p className="text-sm" data-testid="maps-alt-key-status">
        <span className="font-semibold">{t('maps.alt_key')}: </span>
        {q.data ? (saved.key_configured ? t('maps.google_key_set') : t('maps.google_key_missing')) : t('maps.google_key_unknown')}
      </p>
      <label className="block text-sm">
        <span className="font-semibold">{t('maps.alt_key')}</span>
        <input type="password" dir="ltr" autoComplete="off" className="input mt-1 w-full max-w-xl" disabled={!can || clearKey} maxLength={200}
          placeholder={saved.key_configured ? '••••••••••••••••••••' : ''} data-testid="maps-alt-key" value={keyInput}
          onChange={(e) => setKeyInput(e.target.value)} />
        <span className="block text-xs text-mute">{t('maps.alt_key_note')}</span>
      </label>
      {saved.key_configured && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can || keyInput.trim() !== ''} data-testid="maps-alt-key-clear" checked={clearKey}
            onChange={(e) => setClearKey(e.target.checked)} />
          {t('maps.google_key_clear')}
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" data-testid="maps-alt-test"
          disabled={!can || test.isPending || (v.geocode_base_url === '' && v.route_base_url === '' && v.tile_url_template === '')}
          onClick={() => test.mutate({
            geocode_base_url: v.geocode_base_url, route_base_url: v.route_base_url,
            tile_url_template: v.tile_url_template, key: keyInput.trim() || undefined,
          })}>
          {t('maps.alt_test')}
        </button>
        {test.data && <span role="status" className={`text-xs ${test.data.ok ? 'text-okInk' : 'text-lateInk'}`} data-testid="maps-alt-test-result">{test.data.detail}</span>}
        {test.data && test.data.services.length > 0 && (
          <ul className="w-full space-y-0.5 text-xs" data-testid="maps-alt-test-services">
            {test.data.services.map((s) => (
              <li key={s.service} data-testid={`maps-alt-test-${s.service}`} className={s.ok ? 'text-okInk' : 'text-lateInk'}>
                {t(`maps.alt_service_${s.service}`)}: {s.detail}
              </li>
            ))}
          </ul>
        )}
        {test.isError && <span role="alert" className="text-xs text-lateInk" data-testid="maps-alt-test-error">{errText(test.error, t)}</span>}
        <button type="button" className="btn btn-accent" data-testid="maps-alt-save" disabled={!can || !dirty || bad || !q.data}
          onClick={() => { setDeleting(false); setOpen(true); }}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="maps-alt-discard" disabled={!dirty}
          onClick={() => { setF(null); setKeyInput(''); setClearKey(false); setDeleting(false); }}>{t('common.cancel')}</button>
        <button type="button" className="btn" data-testid="maps-alt-delete" disabled={!can || !q.data || (!saved.enabled && !saved.key_configured && saved.provider_name === '' && saved.geocode_base_url === '' && saved.route_base_url === '' && saved.tile_url_template === '')}
          onClick={() => { setDeleting(true); setF({ ...ALT_OFF, version: saved.version }); setKeyInput(''); setClearKey(false); setOpen(true); }}>{t('maps.alt_delete')}</button>
      </div>
      {save.isError && <p role="alert" className="text-xs text-lateInk" data-testid="maps-alt-save-error">{errText(save.error, t)}</p>}
      {open && (
        <FormDialog open onClose={() => { setOpen(false); setDeleting(false); }} testid="maps-alt-dialog" title={t('maps.alt_title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={async (reason) => {
            // Delete is only the explicit delete button: disabling the provider and
            // clearing its addresses by hand saves that state and keeps name, cap
            // and the sealed key, it never silently deletes the whole provider.
            try {
              await save.mutateAsync({
                enabled: v.enabled, provider_name: v.provider_name.trim(), geocode_base_url: v.geocode_base_url,
                route_base_url: v.route_base_url, tile_url_template: v.tile_url_template,
                cap_monthly: v.cap_monthly, hard_stop: v.hard_stop,
                key: keyInput.trim() || undefined, clear_key: clearKey, clear: deleting,
                reason, version: saved.version,
              });
            } catch { return; }
            toast(t('settings.audited')); setOpen(false); setDeleting(false); setF(null); setKeyInput(''); setClearKey(false);
          }} />
      )}
    </div>
  );
}
