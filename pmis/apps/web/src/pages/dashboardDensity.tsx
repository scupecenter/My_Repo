import { useTranslation } from 'react-i18next';
import { DASH_DENSITIES, useDashPrefs } from '@/lib/dashPrefs';

/**
 * Carbon-adapted density control for the PMO / portfolio dashboard (presentation only).
 * Comfortable is the default; normal and compact tighten spacing in two real steps. It reads and writes the one
 * existing dashboard preference (lib/dashPrefs, shared with the site dashboard), so the
 * choice follows the reader across both dashboards and never changes data, filters,
 * permissions or what any card counts. Labels reuse the dashboard's own density strings.
 */
export function DashboardDensityToggle({ testid }: { testid: string }) {
  const { t } = useTranslation();
  const { prefs, set } = useDashPrefs();
  return (
    <div
      role="group"
      aria-label={t('dashView.density')}
      data-carbon="segmented-control"
      data-testid={testid}
      className="ms-auto inline-flex overflow-hidden rounded-md border border-line bg-card"
    >
      {DASH_DENSITIES.map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={prefs.density === d}
          data-testid={`${testid}-${d}`}
          className={
            prefs.density === d
              ? 'bg-accentSoft px-2.5 py-1 text-xs font-semibold text-ink'
              : 'px-2.5 py-1 text-xs font-semibold text-mute hover:bg-hover hover:text-ink'
          }
          onClick={() => set({ density: d })}
        >
          {t(`dashView.density_${d}`)}
        </button>
      ))}
    </div>
  );
}
