import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  activateMapProvider, deactivateMapProvider, deleteMapProvider, mapMobileProviderLabel,
  mapProviderGeocode, mapProviderPlaces, mapProviderRoute, mapProviderTilePath,
  testMapProvider, useMapProviders, useMobileMapProviders, useSaveMapProvider,
  type MapProviderState, type MobileMapProvider,
} from '@/api/mapsProviders';

type Draft = {
  config: Record<string, unknown>;
  secret: string;
  clear_secret: boolean;
  field_mapping: string;
  conflict_policy: string;
};

const FEATURES = ['geocoding', 'places', 'routing', 'tiles'] as const;

/**
 * Settings > Screens > Map > Providers (26+46): full config per provider from
 * the central catalogue (config fields, features, field mapping, conflict
 * policy, sealed write-only secret), test freshness/fingerprint, and
 * save/test/activate/deactivate/delete. OFF by default; any save disables
 * and invalidates the test.
 */
export function MapsProvidersSettings({ can }: { can: boolean }) {
  const { t, i18n } = useTranslation();
  const q = useMapProviders();
  const mobile = useMobileMapProviders();
  const save = useSaveMapProvider();
  const [doorQuery, setDoorQuery] = useState('');
  const [doorNote, setDoorNote] = useState('');
  const [tileSrc, setTileSrc] = useState('');
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [note, setNote] = useState('');
  const ar = i18n.language?.startsWith('ar');

  useEffect(() => {
    if (!q.data) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const p of q.data.providers) {
        if (!next[p.key]) {
          next[p.key] = {
            config: structuredClone(p.config ?? {}),
            secret: '', clear_secret: false,
            field_mapping: JSON.stringify(p.field_mapping ?? {}, null, 1),
            conflict_policy: p.conflict_policy ?? 'manual',
          };
        }
      }
      return next;
    });
  }, [q.data]);

  if (!q.data) return null;
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); setNote(ok); void q.refetch(); }
    catch { setNote(t('maps.providers_failed')); }
  };
  /** End-to-end check of the mobile doors for one active provider: geocode,
   * places, route to the first result, and one tile picture, all through
   * this server exactly as the phone calls them. */
  const checkDoors = async (p: MobileMapProvider) => {
    const done: string[] = [];
    let point: [number, number] | undefined;
    try {
      if (p.operations.includes('geocode') && doorQuery.trim()) {
        const r = await mapProviderGeocode(p.key, doorQuery.trim());
        done.push(`geocode ${r.results.length}`);
        const first = r.results[0];
        if (first) point = [first.lat, first.lon];
      }
      if (p.operations.includes('places') && doorQuery.trim()) {
        const r = await mapProviderPlaces(p.key, doorQuery.trim());
        done.push(`places ${r.results.length}`);
      }
      if (p.operations.includes('route') && point) {
        const r = await mapProviderRoute(p.key, [[32.9, 13.2], point]);
        done.push(r.found ? `route ${Math.round(r.distance_m ?? 0)} m` : 'route -');
      }
      if (p.operations.includes('tiles')) {
        const z = 6, n = 2 ** z;
        const x = Math.floor(((13.2 + 180) / 360) * n);
        const y = Math.floor(((1 - Math.asinh(Math.tan((32.9 * Math.PI) / 180)) / Math.PI) / 2) * n);
        setTileSrc(mapProviderTilePath(p.key, z, x, y));
        done.push('tiles');
      }
      setDoorNote(`${mapMobileProviderLabel(p, i18n.language ?? 'en')}: ${done.join(' · ')}`);
    } catch {
      setDoorNote(t('maps.providers_failed'));
    }
  };
  const setDraft = (key: string, patch: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [key]: { ...d[key]!, ...patch } }));
  const setConfig = (p: MapProviderState, key: string, value: unknown) => {
    const d = drafts[p.key];
    if (d) setDraft(p.key, { config: { ...d.config, [key]: value } });
  };
  const setFeature = (p: MapProviderState, feature: string, on: boolean) => {
    const d = drafts[p.key];
    if (!d) return;
    const features = { ...((d.config.features as Record<string, unknown>) ?? {}), [feature]: on };
    setDraft(p.key, { config: { ...d.config, features } });
  };

  return (
    <section className="card space-y-3 p-4" data-testid="maps-providers">
      <div>
        <h2 className="font-bold">{t('maps.providers_title')}</h2>
        <p className="text-sm text-mute">{t('maps.providers_note')}</p>
      </div>
      {note && <p role="status" className="text-sm">{note}</p>}
      {q.data.providers.map((p: MapProviderState) => {
        const d = drafts[p.key];
        if (!d) return null;
        const features = (d.config.features ?? {}) as Record<string, unknown>;
        const label = ar ? p.label_ar : p.label_en;
        return (
          <div key={p.key} className="space-y-3 rounded border p-3" data-testid={`maps-provider-${p.key}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{label}</span>
              <span className="text-sm text-mute">
                {p.active ? t('maps.provider_active') : t('maps.provider_off')}
                {p.has_secret ? ` · ${t('maps.provider_secret_saved')}` : ''}
                {p.test_status ? ` · ${t('maps.provider_test')}: ${p.test_status}` : ''}
                {p.tested_at ? ` · ${t('maps.provider_tested_at')}: ${new Date(p.tested_at).toLocaleString()}` : ''}
                {p.test_status === 'passed' ? ` · ${p.test_fresh ? t('maps.provider_test_fresh') : t('maps.provider_test_stale')}` : ''}
              </span>
            </div>
            <p className="text-sm text-mute">
              {p.operations.join(' · ')} · {p.attribution}
              {p.fingerprint ? ` · ${t('maps.provider_fingerprint')}: ${p.fingerprint.slice(0, 12)}` : ''}
            </p>
            {can && (
              <>
                <div className="flex flex-wrap gap-3">
                  {p.config_fields.map((f) => (
                    <label key={f.key} className="block text-sm">
                      <span className="font-semibold">{ar ? f.label_ar : f.label_en}</span>
                      {f.kind === 'select' ? (
                        <select className="input mt-1" data-testid={`maps-provider-${p.key}-${f.key}`}
                          value={String(d.config[f.key] ?? '')}
                          onChange={(e) => setConfig(p, f.key, e.target.value)}>
                          {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                        </select>
                      ) : (
                        <input className="input mt-1" dir="ltr" data-testid={`maps-provider-${p.key}-${f.key}`}
                          type={f.kind === 'number' ? 'number' : 'text'}
                          value={String(d.config[f.key] ?? '')}
                          onChange={(e) => setConfig(p, f.key, f.kind === 'number' ? Number(e.target.value) : e.target.value)} />
                      )}
                    </label>
                  ))}
                </div>
                <div className="flex flex-wrap gap-4">
                  {FEATURES.filter((f) => p.operations.includes(f === 'geocoding' ? 'geocode' : f === 'routing' ? 'route' : f)).map((f) => (
                    <label key={f} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" data-testid={`maps-provider-${p.key}-feature-${f}`}
                        checked={features[f] !== false}
                        onChange={(e) => setFeature(p, f, e.target.checked)} />
                      {t(`maps.provider_feature_${f}`)}
                    </label>
                  ))}
                </div>
                <div className="flex flex-wrap gap-3">
                  <label className="block text-sm">
                    <span className="font-semibold">{t('maps.provider_field_mapping')}</span>
                    <textarea className="input mt-1 w-72" dir="ltr" rows={3}
                      data-testid={`maps-provider-${p.key}-mapping`} value={d.field_mapping}
                      onChange={(e) => setDraft(p.key, { field_mapping: e.target.value })} />
                  </label>
                  <label className="block text-sm">
                    <span className="font-semibold">{t('maps.provider_conflict')}</span>
                    <select className="input mt-1" data-testid={`maps-provider-${p.key}-conflict`}
                      value={d.conflict_policy}
                      onChange={(e) => setDraft(p.key, { conflict_policy: e.target.value })}>
                      <option value="manual">{t('maps.provider_conflict_manual')}</option>
                      <option value="provider_wins">{t('maps.provider_conflict_provider')}</option>
                      <option value="local_wins">{t('maps.provider_conflict_local')}</option>
                    </select>
                  </label>
                  {p.secret_required && (
                    <label className="block text-sm">
                      <span className="font-semibold">{t('maps.provider_secret')}</span>
                      <input type="password" className="input mt-1" autoComplete="off" dir="ltr"
                        aria-label={`${label} ${t('maps.provider_secret')}`}
                        value={d.secret} disabled={d.clear_secret}
                        onChange={(e) => setDraft(p.key, { secret: e.target.value })} />
                    </label>
                  )}
                  {p.has_secret && (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={d.clear_secret}
                        data-testid={`maps-provider-${p.key}-clear-secret`}
                        onChange={(e) => setDraft(p.key, { clear_secret: e.target.checked, secret: '' })} />
                      {t('maps.provider_clear_secret')}
                    </label>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="btn" data-testid={`maps-provider-save-${p.key}`}
                    onClick={() => void act(async () => {
                      let mapping: Record<string, string>;
                      try { mapping = JSON.parse(d.field_mapping || '{}') as Record<string, string>; }
                      catch { throw new Error('mapping'); }
                      await save.mutateAsync({
                        provider: p.key, config: d.config,
                        secret: d.secret || undefined, clear_secret: d.clear_secret || undefined,
                        field_mapping: mapping, conflict_policy: d.conflict_policy,
                        reason: 'Maps provider settings', version: p.version,
                      });
                      setDraft(p.key, { secret: '', clear_secret: false });
                    }, t('maps.provider_saved'))}>{t('common.save')}</button>
                  <button type="button" className="btn" data-testid={`maps-provider-test-${p.key}`}
                    disabled={!p.exists}
                    onClick={() => void act(async () => {
                      const r = await testMapProvider(p.key);
                      if (!r.ok) throw new Error(r.detail);
                    }, t('maps.provider_test_passed'))}>{t('maps.provider_test')}</button>
                  <button type="button" className="btn" data-testid={`maps-provider-activate-${p.key}`}
                    disabled={p.test_status !== 'passed' || !p.test_fresh || p.active}
                    onClick={() => void act(() => activateMapProvider(p.key), t('maps.provider_active'))}>
                    {t('maps.provider_activate')}</button>
                  <button type="button" className="btn" data-testid={`maps-provider-deactivate-${p.key}`}
                    disabled={!p.enabled}
                    onClick={() => void act(() => deactivateMapProvider(p.key), t('maps.provider_off'))}>
                    {t('maps.provider_deactivate')}</button>
                  <button type="button" className="btn" data-testid={`maps-provider-delete-${p.key}`}
                    disabled={!p.exists}
                    onClick={() => void act(() => deleteMapProvider(p.key), t('maps.provider_deleted'))}>
                    {t('common.delete')}</button>
                </div>
              </>
            )}
          </div>
        );
      })}
      <div className="space-y-2 rounded border p-3" data-testid="maps-mobile-providers">
        <h3 className="font-semibold">{t('maps.provider_mobile_title')}</h3>
        <p className="text-sm text-mute">{t('maps.provider_mobile_note')}</p>
        {(mobile.data ?? []).length === 0
          ? <p className="text-sm text-mute">{t('maps.provider_mobile_none')}</p>
          : (
            <>
              <label className="block text-sm">
                <span className="font-semibold">{t('maps.provider_mobile_query')}</span>
                <input className="input mt-1" data-testid="maps-mobile-query" value={doorQuery}
                  onChange={(e) => setDoorQuery(e.target.value)} />
              </label>
              {(mobile.data ?? []).map((p) => (
                <div key={p.key} className="flex flex-wrap items-center gap-2" data-testid={`maps-mobile-${p.key}`}>
                  <span className="font-semibold">{mapMobileProviderLabel(p, i18n.language ?? 'en')}</span>
                  <span className="text-sm text-mute">{p.operations.join(' · ')}</span>
                  <button type="button" className="btn" data-testid={`maps-mobile-check-${p.key}`}
                    onClick={() => void checkDoors(p)}>{t('maps.provider_mobile_check')}</button>
                </div>
              ))}
              {doorNote && <p role="status" className="text-sm">{doorNote}</p>}
              {tileSrc && <img src={tileSrc} alt="" width={256} height={256} data-testid="maps-mobile-tile" />}
            </>
          )}
      </div>
    </section>
  );
}
