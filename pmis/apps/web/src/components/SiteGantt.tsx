import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { components } from '@/api/schema';
import { buildGantt, pos } from '@/lib/gantt';
import { SiteNetwork } from './SiteNetwork';

type SiteDetail = components['schemas']['SiteDetail'];

/** Read-only timeline of the stages: baseline (hollow), planned (outline) and actual (filled) dates, the dependency between each stage and the one it waits for, and a line for today. No editing: a date changes only through the existing change and approval flow. */
export function SiteGantt({ site, today, showDeps = true, showGhost = true, showCritical = true, plans, planId = '', onPlan, saved }: {
  site: SiteDetail; today?: string; showDeps?: boolean; showGhost?: boolean; showCritical?: boolean;
  /** V-4 saved baseline: the saved (frozen) plans to pick from, the picked one, and its baseline dates by stage code. Without a pick the official baseline is used. */
  plans?: { id: string; label: string }[]; planId?: string; onPlan?: (id: string) => void; saved?: Record<string, string> | null;
}) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<'timeline' | 'network'>('timeline'); // C-092: the layout choice of the card
  const pipeline = planId && saved ? site.pipeline?.map((n) => ({ ...n, baseline_date: saved[n.code] ?? null })) : site.pipeline;
  const m = buildGantt(pipeline, today ?? new Date().toISOString().slice(0, 10));
  if (!m) return null;
  const nm = (n: { name_en: string; name_ar?: string | null }) => (i18n.language === 'ar' && n.name_ar) || n.name_en;
  const dot = (d: number | null, cls: string, label: string) => d === null ? null : (
    <span key={label} title={label} className={`absolute top-1/2 z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ${cls}`} style={{ left: `${pos(m, d)}%` }} />
  );
  const conflicts = showDeps ? m.deps.filter((d) => d.conflict).length : 0;
  const depOf = (code: string) => (showDeps ? m.deps.find((d) => d.to === code) : undefined);
  const crit = m.critical;
  const isCrit = (code: string) => showCritical && crit.codes.includes(code);
  const iso = (d: number) => new Date(d * 86_400_000).toISOString().slice(0, 10);
  const driverRow = crit.driver ? m.rows.find((r) => r.code === crit.driver) : null;
  return (
    <details className="card my-3 p-3" data-testid="site-gantt">
      <summary className="cursor-pointer text-sm font-semibold">
        {t('gantt.title')}
        {conflicts > 0 && <span className="ms-2 rounded bg-late/10 px-1.5 py-0.5 text-xs font-normal text-late" data-testid="gantt-conflicts">{t('gantt.conflicts', { count: conflicts })}</span>}
      </summary>
      <div className="my-2 flex gap-2" role="group" aria-label={t('gantt.view')}>
        {(['timeline', 'network'] as const).map((v) => (
          <button key={v} type="button" className="btn" aria-pressed={view === v} data-testid={`gantt-view-${v}`} onClick={() => setView(v)}>{t(`gantt.view_${v}`)}</button>
        ))}
      </div>
      {plans && plans.length > 0 && onPlan && (
        <label className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold">{t('gantt.compare')}</span>
          <select className="input h-8 py-0 text-xs" value={planId} onChange={(e) => onPlan(e.target.value)} data-testid="gantt-baseline-pick">
            <option value="">{t('gantt.compare_official')}</option>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          {planId && saved && <span className="text-mute" data-testid="gantt-baseline-note">{t('gantt.compare_note')}</span>}
        </label>
      )}
      {view === 'network' && <SiteNetwork model={m} />}
      <p className="mb-2 mt-1 text-xs text-mute">{view === 'network' ? t('gantt.network_legend') : t('gantt.legend')}</p>
      {view === 'timeline' && (<>
      {showCritical && crit.finish !== null && crit.codes.length > 0 && (
        <p className="mb-2 rounded border border-line bg-card2 px-2 py-1 text-xs" data-testid="gantt-critical-summary" title={t('gantt.critical_tip')}>
          <span className="font-semibold">{t('gantt.critical')}</span>{' '}
          {t('gantt.critical_finish', { date: iso(crit.finish), count: crit.codes.length })}
          {crit.varianceDays !== null && <> {t(crit.varianceDays > 0 ? 'gantt.critical_late' : 'gantt.critical_ontime', { days: Math.abs(crit.varianceDays) })}</>}
          {driverRow && <> {t('gantt.critical_driver', { name: nm(driverRow.node), days: crit.added[driverRow.code] })}</>}
        </p>
      )}
      <div className="relative">
        <ul className="space-y-1">
          {m.rows.map((r) => {
            const dep = depOf(r.code);
            const lo = dep ? Math.min(pos(m, dep.fromDay), pos(m, dep.toDay)) : 0;
            const hi = dep ? Math.max(pos(m, dep.fromDay), pos(m, dep.toDay)) : 0;
            return (
              <li key={r.code} data-ctx data-ctx-value={nm(r.node)} className="flex items-center gap-2 text-sm" data-testid={`gantt-row-${r.code}`} data-critical={isCrit(r.code) ? 'true' : 'false'}>
                <span className={`w-40 shrink-0 truncate ${isCrit(r.code) ? 'border-s-2 border-late ps-1 font-semibold' : ''}`} title={isCrit(r.code) ? t('gantt.critical_row') : undefined}>{nm(r.node)}</span>
                <span className="relative h-5 flex-1 rounded bg-card2" dir="ltr">
                  {dep && (
                    <span
                      data-testid={`gantt-dep-${r.code}`}
                      data-conflict={dep.conflict ? 'true' : 'false'}
                      title={dep.conflict ? t('gantt.dep_conflict') : t('gantt.dep_ok')}
                      className={`absolute top-1/2 -translate-y-1/2 ${dep.conflict || isCrit(r.code) ? 'bg-late' : 'bg-accent/40'} ${isCrit(r.code) ? 'h-1' : 'h-0.5'}`}
                      style={{ left: `${lo}%`, width: `${hi - lo}%` }}
                    />
                  )}
                  {dep && (
                    <span data-testid={`gantt-dep-v-${r.code}`} aria-hidden="true" className={`absolute top-[-0.875rem] z-0 h-6 w-px ${dep.conflict ? 'bg-late' : 'bg-accent/40'}`} style={{ left: `${pos(m, dep.fromDay)}%` }} />
                  )}
                  {showGhost && r.baseline !== null && (r.actual ?? r.planned) !== null && (r.actual ?? r.planned) !== r.baseline && (() => {
                    const cur = (r.actual ?? r.planned) as number;
                    const late = cur > r.baseline;
                    const days = Math.abs(cur - r.baseline);
                    return (
                      <span data-testid={`gantt-ghost-${r.code}`} data-slip={late ? 'late' : 'early'} title={t(late ? 'gantt.ghost_late' : 'gantt.ghost_early', { days })}
                        className={`absolute top-1/2 h-2 -translate-y-1/2 rounded ${late ? 'bg-late/25' : 'bg-accent/25'}`}
                        style={{ left: `${Math.min(pos(m, r.baseline), pos(m, cur))}%`, width: `${Math.abs(pos(m, cur) - pos(m, r.baseline))}%` }} />
                    );
                  })()}
                  {dot(r.baseline, 'border-2 border-mute bg-card', t('gantt.baseline'))}
                  {dot(r.planned, 'border-2 border-accent bg-card', t('gantt.planned'))}
                  {dot(r.actual, 'bg-accent', t('gantt.actual'))}
                </span>
              </li>
            );
          })}
        </ul>
        {m.today !== null && (
          <div className="pointer-events-none absolute inset-y-0 end-0 start-[10.5rem]" aria-hidden="true">
            <span data-testid="gantt-today" title={t('gantt.today')} className="absolute inset-y-0 w-px bg-late" style={{ left: `${pos(m, m.today)}%` }}>
              <span className="absolute -top-4 -translate-x-1/2 rounded bg-late px-1 text-[10px] leading-4 text-white">{t('gantt.today')}</span>
            </span>
          </div>
        )}
      </div>
      </>)}
    </details>
  );
}
