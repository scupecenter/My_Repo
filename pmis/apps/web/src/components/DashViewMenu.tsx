import { Select } from '@/components/Select';
import * as Popover from '@radix-ui/react-popover';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DASH_DENSITIES, useDashPrefs } from '@/lib/dashPrefs';
import { Select } from '@/components/Select';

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
            <Select id="dash-view-density" className="input mt-1 w-full" data-testid="dash-view-density" value={prefs.density} onChange={(e) => set({ density: e.target.value as typeof prefs.density })}>
              {DASH_DENSITIES.map((d) => <option key={d} value={d}>{t(`dashView.density_${d}`)}</option>)}
            </Select>
            <span className="mt-1 block text-xs text-mute">{t('dashView.density_hint')}</span>
          </label>
          <p className="text-xs text-mute">{t('dashView.saved_here')}</p>
          <button type="button" className="btn w-full" data-testid="dash-view-reset" onClick={reset}><RotateCcw size={14} />{t('dashView.reset')}</button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
