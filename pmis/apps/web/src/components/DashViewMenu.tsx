import { DASH_DENSITIES, DASH_NUMBER_SIZES, useDashPrefs, type DashNumberSize } from '@/lib/dashPrefs';
          <label className="block" htmlFor="dash-view-numsize">
            <span className="font-semibold">{t('dashView.number_size')}</span>
            <select id="dash-view-numsize" className="input mt-1 w-full" data-testid="dash-view-numsize" value={prefs.number_size} onChange={(e) => set({ number_size: e.target.value as DashNumberSize })}>
              {DASH_NUMBER_SIZES.map((d) => <option key={d} value={d}>{t(`dashView.size_${d}`)}</option>)}
            <span className="mt-1 block text-xs text-mute">{t('dashView.number_size_hint')}</span>
