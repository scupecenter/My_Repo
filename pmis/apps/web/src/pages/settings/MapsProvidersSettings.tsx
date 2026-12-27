import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  activateMapProvider, deleteMapProvider, testMapProvider, useMapProviders, useSaveMapProvider,
  type MapProviderState,
} from '@/api/mapsProviders';

/**
 * Settings > Screens > Map > Providers (26+46): Google, Nominatim, OSRM, Mapbox, HERE.
 * Every provider is OFF by default; the admin saves config + a sealed write-only secret,
 * runs Test, and only then activates. Any save disables and invalidates the test.
 * Labels come from the catalogue in Arabic and English.
 */
export function MapsProvidersSettings({ can }: { can: boolean }) {
  const { t, i18n } = useTranslation();
  const q = useMapProviders();
  const save = useSaveMapProvider();
  const [secret, setSecret] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const ar = i18n.language?.startsWith('ar');
  if (!q.data) return null;
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); setNote(ok); void q.refetch(); }
    catch { setNote(t('maps.providers_failed')); }
  };
  return (
    <section className="card space-y-3 p-4" data-testid="maps-providers">
      <div>
        <h2 className="font-bold">{t('maps.providers_title')}</h2>
        <p className="text-sm text-mute">{t('maps.providers_note')}</p>
      </div>
      {note && <p role="status" className="text-sm">{note}</p>}
      {q.data.providers.map((p: MapProviderState) => (
        <div key={p.key} className="space-y-2 rounded border p-3" data-testid={`maps-provider-${p.key}`}>
          <div className="flex items-center justify-between">
            <span className="font-semibold">{ar ? p.label_ar : p.label_en}</span>
            <span className="text-sm text-mute">
              {p.active ? t('maps.provider_active') : t('maps.provider_off')}
              {p.has_secret ? ` · ${t('maps.provider_secret_saved')}` : ''}
              {p.test_status ? ` · ${t('maps.provider_test')}: ${p.test_status}` : ''}
            </span>
          </div>
          <p className="text-sm text-mute">{p.operations.join(' · ')}</p>
          {can && (
            <div className="flex flex-wrap items-center gap-2">
              {p.secret_required && (
                <input type="password" className="input" autoComplete="off"
                  aria-label={`${ar ? p.label_ar : p.label_en} ${t('maps.provider_secret')}`}
                  placeholder={t('maps.provider_secret')}
                  value={secret[p.key] ?? ''}
                  onChange={(e) => setSecret({ ...secret, [p.key]: e.target.value })} />
              )}
              <button type="button" className="btn" data-testid={`maps-provider-save-${p.key}`}
                onClick={() => void act(async () => {
                  await save.mutateAsync({
                    provider: p.key, config: p.config, secret: secret[p.key] || undefined,
                    field_mapping: p.field_mapping, conflict_policy: p.conflict_policy,
                    reason: 'Maps provider settings', version: p.version,
                  });
                  setSecret({ ...secret, [p.key]: '' });
                }, t('maps.provider_saved'))}>{t('common.save')}</button>
              <button type="button" className="btn" data-testid={`maps-provider-test-${p.key}`}
                onClick={() => void act(async () => {
                  const r = await testMapProvider(p.key);
                  if (!r.ok) throw new Error(r.detail);
                }, t('maps.provider_test_passed'))}>{t('maps.provider_test')}</button>
              <button type="button" className="btn" data-testid={`maps-provider-activate-${p.key}`}
                disabled={p.test_status !== 'passed'}
                onClick={() => void act(() => activateMapProvider(p.key), t('maps.provider_active'))}>
                {t('maps.provider_activate')}</button>
              <button type="button" className="btn" data-testid={`maps-provider-delete-${p.key}`}
                onClick={() => void act(() => deleteMapProvider(p.key), t('maps.provider_deleted'))}>
                {t('common.delete')}</button>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
