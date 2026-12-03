import { useTranslation } from 'react-i18next';
import { Tabs } from '@/components/ui';
import { phaseLabel, type SitePhase } from '@/lib/sitePhases';

/**
 * The one phase row of the site page (W1, 2026-11-23): "All" first, then the phases of the site's workflow version in
 * their configured order. A phase with no task that applies to the site is disabled, with a tooltip. Left and Right
 * (mirrored in RTL) move between the enabled tabs.
 */
export function SitePhaseTabs({ phases, value, empty, onChange }: { phases: SitePhase[]; value: string; empty: (p: SitePhase) => boolean; onChange: (p: SitePhase | null) => void }) {
  const { t, i18n } = useTranslation();
  const tabs = [{ code: '', label: t('sites.stream_all'), phase: null as SitePhase | null, off: false }, ...phases.map((p) => ({ code: p.code, label: phaseLabel(t, i18n.language, p), phase: p, off: empty(p) }))];
  return (
    <Tabs label={t('site.phases')} testid="site-phase-tabs" className="mb-3 mt-3" value={value} onChange={(code) => onChange(tabs.find((x) => x.code === code)?.phase ?? null)}
      tabs={tabs.map((x) => ({ key: x.code, label: x.label, disabled: x.off, title: x.off ? t('site.phase_empty') : undefined, testid: `site-phase-tab-${x.code || 'ALL'}` }))} />
  );
}
