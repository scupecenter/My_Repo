import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { useCapacityPeople, useCapacityPlan } from '@/api/settings';
import { useRegions } from '@/api/sites';
import type { CapacityCell, CapacityHoursCell } from '@/api/types';
import { PageHeader, Toolbar } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton, NoPermission } from '@/components/States';
import { LayoutPanel } from '@/components/LayoutPanel';
import { loadPref, savePref } from '@/lib/localPref';
import { DENSITIES, type Density } from '@/lib/tablePrefs';

const TONE: Record<CapacityCell['status'] | CapacityHoursCell['status'], string> = { none: 'bg-card2 text-mute', ok: 'bg-openBg text-openInk', tight: 'bg-waitBg text-waitInk', over: 'bg-lateBg text-lateInk' };

/** Short date of a week's Monday, in the language of the page. */
const weekLabel = (d: string, lang: string) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-LY' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

/**
 * Capacity planning (migration 0666, contract 0.15.595): per region and skill, the days the crews can work each week against the days the open tasks
 * need. Green up to 85 %, amber up to 100 %, red above. The crews, skills and efforts come from Settings > Screens > Capacity planning.
 */
export function Capacity() {
  const { t, i18n } = useTranslation();
  const [region, setRegion] = useState('');
  const [view, setView] = useState<'regions' | 'people'>('regions');
  const regions = useRegions();
  const q = useCapacityPlan(region);
  const pq = useCapacityPeople(region, view === 'people');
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
      </div>
    );
  };
  const peopleBody = () => {
    if (pq.isLoading) return <LoadingSkeleton testid="capacity-people-loading" />;
    if (pq.error instanceof ApiError && pq.error.status === 403) return <NoPermission testid="capacity-forbidden" />;
    if (pq.isError || !pq.data) return <ErrorState onRetry={() => void pq.refetch()} testid="capacity-people-error" />;
    const p = pq.data;
    if (!p.enabled) return <EmptyState title={t('capacity.people_empty')} hint={t('capacity.people_empty_hint')} testid="capacity-people-off" />;
    const unassigned = p.unassigned.demand_hours.some((n) => n > 0) || p.unassigned.unestimated.some((n) => n > 0);
    if (!p.people.length && !unassigned) return <EmptyState title={t('capacity.people_none')} testid="capacity-people-none" />;
    return (
      <section className="card overflow-x-auto p-3" data-testid="capacity-people">
        <table className="w-full text-sm">
          <thead><tr><th scope="col" className="p-1 text-start">{t('capacity.person')}</th>{p.weeks.map((w) => <th key={w} scope="col" className="p-1 text-center text-xs font-semibold text-mute">{weekLabel(w, lang)}</th>)}</tr></thead>
          <tbody>
            {p.people.map((x) => (
              <tr key={x.person.id} data-testid={`capacity-person-${x.person.employee_id ?? x.person.id}`}>
                <th scope="row" className="p-1 text-start font-semibold">{x.person.display_name}{x.off_matrix && <span className="chip ms-2 bg-card2 text-mute" data-testid={`capacity-off-matrix-${x.person.employee_id}`} title={t('capacity.off_matrix_tip')}>{t('capacity.off_matrix')}</span>}</th>
                {x.cells.map((c, i) => (
                  <td key={i} className="p-1 text-center">
                    <span className={`chip w-full justify-center ${TONE[c.status]}`} data-status={c.status} data-testid={`capacity-person-cell-${x.person.employee_id ?? x.person.id}-${i}`}
                      title={t('capacity.person_tip', { demand: c.demand_hours, capacity: c.capacity_hours })}>
                      {c.status === 'none' ? '-' : c.load_pct === null ? t('capacity.no_crew') : `${c.load_pct}%`}
                    </span>
                  </td>
                ))}
              </tr>
            ))}
            {unassigned && (
              <tr data-testid="capacity-unassigned">
                <th scope="row" className="p-1 text-start text-xs font-semibold text-mute">{t('capacity.unassigned')}</th>
                {p.unassigned.demand_hours.map((n, i) => <td key={i} className="p-1 text-center text-xs text-mute">{n || ''}</td>)}
              </tr>
            )}
          </tbody>
        </table>
      </section>
    );
  };
  return (
    <div className="space-y-4" data-testid="page-capacity" data-cap-density={density}>
      <PageHeader title={t('capacity.title')} subtitle={t('capacity.subtitle')} settings="capacity" />
      <Toolbar filters={
        <select className="input w-auto" aria-label={t('sites.all_regions')} data-testid="capacity-region" value={region} onChange={(e) => setRegion(e.target.value)}>
          <option value="">{t('sites.all_regions')}</option>
          {(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{(lang === 'ar' && r.name_ar) || r.name_en}</option>)}
        </select>
      } tools={<Link className="btn" to="/admin/settings/screens/capacity" data-testid="capacity-edit">{t('capacity.edit')}</Link>} />
      <div role="group" className="flex gap-2" aria-label={t('capacity.title')}>
        {(['regions', 'people'] as const).map((k) => <button key={k} type="button" aria-pressed={view === k} className={`btn ${view === k ? 'btn-accent' : ''}`} data-testid={`capacity-view-${k}`} onClick={() => setView(k)}>{t(`capacity.view_${k}`)}</button>)}
      </div>
      {view === 'people' ? peopleBody() : body()}
      } tools={<>
        <LayoutPanel testid="capacity-layout" display={{ density: { value: density, options: DENSITIES, onChange: (v) => setDensity(v as Density) }, onReset: () => setDensity('normal') }} />
        <Link className="btn" to="/admin/settings/screens/capacity" data-testid="capacity-edit">{t('capacity.edit')}</Link>
      </>} />
      {body()}
    </div>
  );
}
