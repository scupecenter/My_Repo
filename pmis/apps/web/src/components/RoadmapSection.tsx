import { Route } from 'lucide-react';
import { QueryError } from './States';
import { useTranslation } from 'react-i18next';
import { useDashboardOps } from '@/api/dashboard';

/**
 * C-091: the roadmap layer above the sites. One lane per rollout phase (the project phase of the sites), with the share of its sites completed, in
 * progress, on hold and not started, how many are on air, and the planned end of the whole rollout. Read only and derived: the phases and their
 * sites come from the sites, nothing is typed here. It uses the same data and rights as the dashboard phase scope (a caller without a dashboard
 * region sees the "not available" line).
 */
export function RoadmapSection() {
  const { t } = useTranslation();
  const q = useDashboardOps({});
  const p = q.data?.phase_scope;
  const rows = (p?.phases ?? []).filter((r) => r.sites > 0);
  const seg = (n: number, of: number, cls: string, label: string) => (n > 0 ? <span title={`${label}: ${n}`} className={`h-full ${cls}`} style={{ width: `${(n / of) * 100}%` }} /> : null);
  return (
    <section className="card space-y-3 p-4" data-testid="seq-roadmap">
      <h2 className="flex items-center gap-2 font-bold"><Route size={18} aria-hidden />{t('roadmap.title')}</h2>
      <p className="text-sm text-mute">{t('roadmap.note')}</p>
      {q.isError ? <QueryError error={q.error} onRetry={() => void q.refetch()} />
        : !q.data ? <p className="text-mute" role="status" data-testid="roadmap-loading">{t('common.loading')}</p>
        : !p?.available || rows.length === 0 ? <p className="text-mute" data-testid="roadmap-empty">{t('roadmap.empty')}</p> : (
          <>
            {p.monthly_on_air_auto?.planned_end && (
              <p className="text-sm" data-testid="roadmap-end">{t('roadmap.planned_end')} <b className="tnum" dir="ltr">{p.monthly_on_air_auto.planned_end}</b></p>
            )}
            <ol className="space-y-2" data-testid="roadmap-lanes">
              {rows.map((r) => (
                <li key={r.phase ?? 'none'} data-testid={`roadmap-lane-${r.phase ?? 'none'}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <b>{r.phase ?? t('roadmap.no_phase')}</b>
                    <span className="text-mute tnum">{t('roadmap.on_air', { on: r.on_air, total: r.sites })}{r.progress_pct !== null ? ` · ${r.progress_pct}%` : ''}</span>
                  </div>
                  <div className="mt-1 flex h-3 overflow-hidden rounded bg-card2" dir="ltr" role="img" aria-label={t('roadmap.bar', { done: r.completed, active: r.in_progress, hold: r.on_hold, todo: r.not_started })}>
                    {seg(r.completed, r.sites, 'bg-accent', t('roadmap.completed'))}
                    {seg(r.in_progress, r.sites, 'bg-accent/50', t('roadmap.in_progress'))}
                    {seg(r.on_hold, r.sites, 'bg-late/60', t('roadmap.on_hold'))}
                    {seg(r.not_started, r.sites, 'bg-line', t('roadmap.not_started'))}
                  </div>
                </li>
              ))}
            </ol>
            <p className="text-xs text-mute">{t('roadmap.legend')}</p>
          </>
        )}
    </section>
  );
}
