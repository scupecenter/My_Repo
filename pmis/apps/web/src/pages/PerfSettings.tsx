import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { exportPerfSettings, loadPerfSettings, perfPlan, rollbackPerfSettings, savePerfSettings, type PerfSettingsResponse } from '@/api/perfSettings';
import { LoadingSkeleton } from '@/components/States';
import { ResponsiveImage } from '@/components/ResponsiveImage';
import { perfSettings, resolvePerfSettings, setPerfSettings, useDebouncedValue, type PerfSettings as PerfSettingsValue } from '@/lib/perf';
import { Select } from '@/components/ui/Select';

/**
 * Safe-performance settings in their place (PERF-20261213-08/09/10): the admin
 * only chooses, activates and adds data — duplicate-request prevention,
 * search/filter debounce, fixed skeleton geometry and modern-image/lazy
 * behaviour are stored hierarchically (global -> tenant -> project -> role ->
 * user), versioned, rollback-able and exported, with a live preview of each
 * item. No general cache, no optimistic update, no streaming.
 */
export function PerfSettings() {
  const { t } = useTranslation();
  const [data, setData] = useState<PerfSettingsResponse | null>(null);
  const [draft, setDraft] = useState<PerfSettingsValue>(() => perfSettings());
  const [scope, setScope] = useState('global');
  const [scopeId, setScopeId] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [term, setTerm] = useState('');
  const debounced = useDebouncedValue(term, draft.searchDebounceMs);

  useEffect(() => {
    let live = true;
    loadPerfSettings()
      .then((r) => { if (live) { setData(r); setDraft(r.settings); } })
      .catch(() => { if (live) setErr(t('perf.load_failed')); });
    return () => { live = false; };
  }, [t]);

  const num = (key: keyof PerfSettingsValue) => (
    <input type="number" className="input w-28" data-testid={`perf-${key}`} value={Number(draft[key])}
      onChange={(e) => setDraft(resolvePerfSettings({ ...draft, [key]: Number(e.target.value) }))} />
  );
  const bool = (key: 'dedupeGet' | 'lazyNonCriticalImages') => (
    <input type="checkbox" className="h-4 w-4" data-testid={`perf-${key}`} checked={draft[key]}
      onChange={(e) => setDraft(resolvePerfSettings({ ...draft, [key]: e.target.checked }))} />
  );

  async function save() {
    setErr(''); setMsg('');
    try {
      const r = await savePerfSettings(scope, scopeId, draft, reason || t('perf.default_reason'));
      setPerfSettings(draft);
      setMsg(t('perf.saved', { version: r.version }));
      setData(await loadPerfSettings());
    } catch { setErr(t('perf.save_failed')); }
  }
  async function rollback(version: number, layerScope: string, layerScopeId: string) {
    setErr(''); setMsg('');
    try {
      const r = await rollbackPerfSettings(layerScope, layerScopeId, version, reason || t('perf.default_reason'));
      setMsg(t('perf.rolled_back', { version: r.version }));
      const fresh = await loadPerfSettings();
      setData(fresh); setDraft(fresh.settings);
    } catch { setErr(t('perf.save_failed')); }
  }
  async function downloadExport() {
    const payload = await exportPerfSettings().catch((err: unknown) => { console.warn('[perf-export] failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    if (!payload) { setErr(t('perf.save_failed')); return; }
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'perf-settings.json'; a.click();
    URL.revokeObjectURL(url);
  }
  async function previewPlan() {
    const r = await perfPlan('image-plan', { src: '/media/photo.{format}?w={w}', width: 640, height: 480 }).catch((err: unknown) => { console.warn('[perf-plan] failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    setMsg(r ? JSON.stringify(r) : t('perf.save_failed'));
  }

  if (!data && !err) return <LoadingSkeleton variant="cards" testid="perf-loading" />;
  return (
    <main className="space-y-4 p-4" data-testid="perf-settings">
      <header>
        <h1 className="text-xl font-bold">{t('perf.title')}</h1>
        <p className="text-sm text-mute">{t('perf.hint')}</p>
      </header>
      {err && <p role="alert" className="text-sm" data-testid="perf-error">{err}</p>}
      {msg && <p role="status" className="text-sm" data-testid="perf-message">{msg}</p>}

      <section className="card space-y-3 p-4" data-testid="perf-requests">
        <h2 className="font-semibold">{t('perf.requests')}</h2>
        <label className="flex items-center gap-2 text-sm">{bool('dedupeGet')} {t('perf.dedupe')}</label>
        <label className="flex items-center gap-2 text-sm">{t('perf.search_debounce')} {num('searchDebounceMs')}</label>
        <label className="flex items-center gap-2 text-sm">{t('perf.filter_debounce')} {num('filterDebounceMs')}</label>
        <label className="flex items-center gap-2 text-sm">{t('perf.preview_search')}
          <input className="input w-56" data-testid="perf-preview-term" value={term} onChange={(e) => setTerm(e.target.value)} />
          <span data-testid="perf-preview-debounced">{debounced}</span>
        </label>
        <p className="text-xs text-mute">{t('perf.no_cache')}</p>
      </section>

      <section className="card space-y-3 p-4" data-testid="perf-skeletons">
        <h2 className="font-semibold">{t('perf.skeletons')}</h2>
        <label className="flex items-center gap-2 text-sm">{t('perf.skeleton_rows')} {num('skeletonRows')}</label>
        <label className="flex items-center gap-2 text-sm">{t('perf.skeleton_cards')} {num('skeletonCards')}</label>
        <label className="flex items-center gap-2 text-sm">{t('perf.skeleton_row_height')} {num('skeletonRowHeightPx')}</label>
        <label className="flex items-center gap-2 text-sm">{t('perf.skeleton_card_height')} {num('skeletonCardHeightPx')}</label>
        <LoadingSkeleton variant="cards" testid="perf-skeleton-preview" decorative />
      </section>

      <section className="card space-y-3 p-4" data-testid="perf-images">
        <h2 className="font-semibold">{t('perf.images')}</h2>
        <label className="flex items-center gap-2 text-sm">{bool('lazyNonCriticalImages')} {t('perf.lazy')}</label>
        <p className="text-sm">{t('perf.formats')}: {draft.imageFormats.join(', ')} · {t('perf.widths')}: {draft.imageWidths.join(', ')}</p>
        <label className="flex items-center gap-2 text-sm">{t('perf.sizes')}
          <input className="input w-96 max-w-full" data-testid="perf-imageSizes" value={draft.imageSizes}
            onChange={(e) => setDraft(resolvePerfSettings({ ...draft, imageSizes: e.target.value }))} />
        </label>
        <ResponsiveImage src="/media/photo.{format}?w={w}" alt="" width={640} height={480} testid="perf-image-preview" className="max-w-full rounded" />
        <p className="text-xs text-mute">{t('perf.critical_never_lazy')}</p>
        <button type="button" className="btn" data-testid="perf-plan" onClick={() => void previewPlan()}>{t('perf.plan')}</button>
      </section>

      <section className="card space-y-3 p-4" data-testid="perf-save">
        <h2 className="font-semibold">{t('perf.save_title')}</h2>
        <label className="flex items-center gap-2 text-sm">{t('perf.scope')}
          <Select className="input" data-testid="perf-scope" value={scope} onChange={(e) => setScope(e.target.value)}>
            {(data?.scopes ?? ['global', 'tenant', 'project', 'role', 'user']).map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        </label>
        <label className="flex items-center gap-2 text-sm">{t('perf.scope_id')}
          <input className="input w-56" data-testid="perf-scope-id" value={scopeId} onChange={(e) => setScopeId(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">{t('perf.reason')}
          <input className="input w-96 max-w-full" data-testid="perf-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" data-testid="perf-save-button" onClick={() => void save()}>{t('perf.save')}</button>
          <button type="button" className="btn" data-testid="perf-export" onClick={() => void downloadExport()}>{t('perf.export')}</button>
        </div>
        <ul className="space-y-1 text-sm" data-testid="perf-layers">
          {(data?.layers ?? []).map((layer) => (
            <li key={`${layer.scope}:${layer.scope_id}:${layer.version}`} className="flex items-center gap-2">
              <span>{layer.scope}{layer.scope_id ? `:${layer.scope_id}` : ''} v{layer.version}</span>
              <button type="button" className="btn px-2 py-1" data-testid={`perf-rollback-${layer.scope}-${layer.version}`}
                onClick={() => void rollback(layer.version, layer.scope, layer.scope_id)}>{t('perf.rollback')}</button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
