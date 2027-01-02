import * as Popover from '@radix-ui/react-popover';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DASH_DENSITIES, DASH_NUMBER_SIZES, DASH_TV_SECONDS, DASH_TV_ZOOMS, useDashPrefs, type DashNumberSize, type DashTvZoom } from '@/lib/dashPrefs';

/** "View" menu of the Dashboard toolbar: the reader's own look of the page (density now; number size, TV options and saved views join it). Saved in this browser. */
export function DashViewMenu() {
  const { t } = useTranslation();
  const { prefs, set, reset } = useDashPrefs();
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="btn print:hidden" data-testid="dash-view" aria-label={t('dashView.title')}><SlidersHorizontal size={16} />{t('dashView.title')}</button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} data-testid="dash-view-panel" className="card z-50 w-72 space-y-3 p-3 text-sm">
          <label className="block" htmlFor="dash-view-density">
            <span className="font-semibold">{t('dashView.density')}</span>
            <select id="dash-view-density" className="input mt-1 w-full" data-testid="dash-view-density" value={prefs.density} onChange={(e) => set({ density: e.target.value as typeof prefs.density })}>
              {DASH_DENSITIES.map((d) => <option key={d} value={d}>{t(`dashView.density_${d}`)}</option>)}
            </select>
            <span className="mt-1 block text-xs text-mute">{t('dashView.density_hint')}</span>
          </label>
          <label className="block" htmlFor="dash-view-numsize">
            <span className="font-semibold">{t('dashView.number_size')}</span>
            <select id="dash-view-numsize" className="input mt-1 w-full" data-testid="dash-view-numsize" value={prefs.number_size} onChange={(e) => set({ number_size: e.target.value as DashNumberSize })}>
              {DASH_NUMBER_SIZES.map((d) => <option key={d} value={d}>{t(`dashView.size_${d}`)}</option>)}
            </select>
            <span className="mt-1 block text-xs text-mute">{t('dashView.number_size_hint')}</span>
          </label>
          <label className="flex items-center gap-2"><input type="checkbox" data-testid="dash-view-lazy" checked={prefs.lazy} onChange={(e) => set({ lazy: e.target.checked })} />{t('dashView.lazy')}</label>
          <span className="block text-xs text-mute">{t('dashView.lazy_hint')}</span>
          <fieldset className="space-y-2 rounded-md border border-line p-2" data-testid="dash-view-tv">
            <legend className="px-1 font-semibold">{t('dashView.tv')}</legend>
            <label className="block" htmlFor="dash-view-tvzoom">{t('dashView.tv_zoom')}
              <select id="dash-view-tvzoom" className="input mt-1 w-full" data-testid="dash-view-tvzoom" value={prefs.tv_zoom} onChange={(e) => set({ tv_zoom: e.target.value as DashTvZoom })}>
                {(Object.keys(DASH_TV_ZOOMS) as DashTvZoom[]).map((z) => <option key={z} value={z}>{t(`dashView.size_${z}`)}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" data-testid="dash-view-tvrotate" checked={prefs.tv_rotate} onChange={(e) => set({ tv_rotate: e.target.checked })} />{t('dashView.tv_rotate')}</label>
            <label className="block" htmlFor="dash-view-tvsec">{t('dashView.tv_seconds')}
              <select id="dash-view-tvsec" className="input mt-1 w-full" data-testid="dash-view-tvsec" disabled={!prefs.tv_rotate} value={prefs.tv_rotate_seconds} onChange={(e) => set({ tv_rotate_seconds: Number(e.target.value) })}>
                {DASH_TV_SECONDS.map((n) => <option key={n} value={n}>{t('dashView.tv_n_seconds', { n })}</option>)}
              </select>
            </label>
            <p className="text-xs text-mute">{t('dashView.tv_hint')}</p>
          </fieldset>
          <p className="text-xs text-mute">{t('dashView.saved_here')}</p>
          <button type="button" className="btn w-full" data-testid="dash-view-reset" onClick={reset}><RotateCcw size={14} />{t('dashView.reset')}</button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
