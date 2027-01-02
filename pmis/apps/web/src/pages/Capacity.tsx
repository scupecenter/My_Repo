import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { useCapacityLevelling, useCapacityPlan } from '@/api/settings';
import { useRegions } from '@/api/sites';
import type { CapacityCell } from '@/api/types';
import { PageHeader, Toolbar } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton, NoPermission } from '@/components/States';
import { LayoutPanel } from '@/components/LayoutPanel';
import { loadPref, savePref } from '@/lib/localPref';
import { DENSITIES, type Density } from '@/lib/tablePrefs';
import { Select } from '@/components/ui/Select';

const TONE: Record<CapacityCell['status'], string> = { none: 'bg-card2 text-mute', ok: 'bg-openBg text-openInk', tight: 'bg-waitBg text-waitInk', over: 'bg-lateBg text-lateInk' };

/** Short date of a week's Monday, in the language of the page. */
const weekLabel = (d: string, lang: string) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-LY' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

/**
 * Capacity planning (migration 0666, contract 0.15.595): per region and skill, the days the crews can work each week against the days the open tasks
 * need. Green up to 85 %, amber up to 100 %, red above. The crews, skills and efforts come from Settings > Screens > Capacity planning.
 */
export function Capacity() {
  const { t, i18n } = useTranslation();
  const [region, setRegion] = useState('');
  const regions = useRegions();
  const q = useCapacityPlan(region);
  const lv = useCapacityLevelling(region);
  const lang = i18n.language;
  // the reader's own density of the grid, kept in this browser like every other view preference (the Layout panel of this screen)
  const [density, setDensityState] = useState<Density>(() => {
    const v = loadPref<{ density?: unknown }>('capacity.prefs', {}).density;
    return (DENSITIES as readonly unknown[]).includes(v) ? (v as Density) : 'normal';
  });
  const setDensity = (d: Density) => { setDensityState(d); savePref('capacity.prefs', { density: d }); };
  const pad = density === 'compact' ? 'p-0.5' : density === 'comfortable' ? 'p-2' : 'p-1';
  const body = () => {
    if (q.isLoading) return <LoadingSkeleton testid="capacity-loading" />;
    if (q.error instanceof ApiError && q.error.status === 403) return <NoPermission testid="capacity-forbidden" />;
    if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="capacity-error" />;
    const p = q.data;
    if (!p.regions.length) return <EmptyState title={t('capacity.empty')} hint={t('capacity.empty_hint')} testid="capacity-empty" />;
    return (
      <div className="space-y-4">
        <p className="flex flex-wrap gap-2 text-xs" data-testid="capacity-legend">
          {(['ok', 'tight', 'over'] as const).map((s) => <span key={s} className={`chip ${TONE[s]}`}>{t(`capacity.status_${s}`)}</span>)}
          {p.undated_tasks > 0 && <span className="chip bg-card2 text-mute" data-testid="capacity-undated">{t('capacity.undated', { n: p.undated_tasks })}</span>}
        </p>
        {p.regions.map((r) => (
          <section key={r.region_id} className="card overflow-x-auto p-3" data-testid={`capacity-region-${r.region_id}`}>
            <h2 className="mb-2 font-bold">{(lang === 'ar' && r.name_ar) || r.name_en} <span className="text-xs font-normal text-mute">{t('capacity.crews', { n: r.crews })}</span></h2>
            <table className="w-full text-sm">
              <caption className="sr-only">{t('capacity.crews')}</caption>
              <thead><tr><th scope="col" className={`${pad} text-start`}>{t('capacity.skill')}</th>{p.weeks.map((w) => <th key={w} scope="col" className={`${pad} text-center text-xs font-semibold text-mute`}>{weekLabel(w, lang)}</th>)}</tr></thead>
              <tbody>
                {r.skills.map((s) => (
                  <tr key={s.skill} data-testid={`capacity-row-${r.region_id}-${s.skill}`}>
                    <th scope="row" className={`${pad} text-start font-semibold`}>{(lang === 'ar' && s.name_ar) || s.name_en}</th>
                    {s.cells.map((c, i) => (
                      <td key={i} className={`${pad} text-center`}>
                        <span className={`chip w-full justify-center ${TONE[c.status]}`} data-testid={`capacity-cell-${r.region_id}-${s.skill}-${i}`} data-status={c.status}
                          title={t('capacity.cell_tip', { demand: c.demand_days, capacity: c.capacity_days })}>
                          {c.status === 'none' ? '-' : c.load_pct === null ? t('capacity.no_crew') : `${c.load_pct}%`}
                        </span>
                      </td>
                    ))}
                  </tr>
                ))}
                {r.unestimated.some((n) => n > 0) && (
                  <tr data-testid={`capacity-unest-${r.region_id}`}>
                    <th scope="row" className={`${pad} text-start text-xs font-semibold text-mute`} title={t('capacity.unest_tip')}>{t('capacity.unest')}</th>
                    {r.unestimated.map((n, i) => <td key={i} className={`${pad} text-center text-xs text-mute`}>{n || ''}</td>)}
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        ))}
        <section className="card p-3" data-testid="capacity-levelling">
          <h2 className="font-bold">{t('capacity.levelling_title')}</h2>
          <p className="mb-2 text-xs text-mute">{t('capacity.levelling_hint')}</p>
          {(lv.data?.regions ?? []).length === 0 ? <p className="text-sm text-mute" data-testid="capacity-levelling-none">{t('capacity.levelling_none')}</p> : (lv.data?.regions ?? []).map((r) => r.skills.map((s) => (
            <div key={`${r.region_id}-${s.skill}`} className="mb-2">
              <h3 className="text-sm font-semibold">{r.code} · {(lang === 'ar' && s.name_ar) || s.name_en}</h3>
              <ul className="list-disc ps-5 text-sm">
                {s.moves.map((m) => (
                  <li key={m.task_id} data-testid={`capacity-move-${m.task_id}`}>
                    <Link className="underline" to={`/sites/${m.site_id}`}>{t('capacity.levelling_move', { site: m.site_code, task: m.task_code, days: m.days, from: weekLabel(m.from, lang), to: weekLabel(m.to, lang) })}</Link>
                  </li>
                ))}
              </ul>
            </div>
          )))}
        </section>
      </div>
    );
  };
  return (
    <div className="space-y-4" data-testid="page-capacity" data-cap-density={density}>
      <PageHeader title={t('capacity.title')} subtitle={t('capacity.subtitle')} settings="capacity" />
      <Toolbar filters={
        <Select className="input w-auto" aria-label={t('sites.all_regions')} data-testid="capacity-region" value={region} onChange={(e) => setRegion(e.target.value)}>
          <option value="">{t('sites.all_regions')}</option>
          {(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{(lang === 'ar' && r.name_ar) || r.name_en}</option>)}
        </Select>
      } tools={<>
        <LayoutPanel testid="capacity-layout" display={{ density: { value: density, options: DENSITIES, onChange: (v) => setDensity(v as Density) }, onReset: () => setDensity('normal') }} />
        <Link className="btn" to="/admin/settings/screens/capacity" data-testid="capacity-edit">{t('capacity.edit')}</Link>
      </>} />
      {body()}
    </div>
  );
}
