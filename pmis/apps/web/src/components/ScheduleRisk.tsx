import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSiteScheduleRisk } from '@/api/x';
import { ErrorState, LoadingSkeleton } from '@/components/States';

/**
 * Schedule risk of a site (FT2-14, contract 0.15.8601). Monte Carlo over the open tasks: finish dates at three confidence levels, the chance of meeting a
 * target date, the spread of the runs and the tasks most often on the longest path. Read only and computed on demand; Settings > Data > System values
 * turns it on and sets the runs and the best and worst case. The histogram is plain markup, so it works on a phone and needs no chart library.
 */
export function SiteScheduleRisk({ siteId }: { siteId: string }) {
  const { t, i18n } = useTranslation();
  const [target, setTarget] = useState('');
  const q = useSiteScheduleRisk(siteId, target);
  const ar = i18n.language === 'ar';
  if (q.isLoading) return <LoadingSkeleton rows={4} testid="sr-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="sr-error" />;
  const d = q.data;
  if (!d.enabled) {
    return (
      <section className="card space-y-2 p-4" data-testid="site-schedule-risk-off">
        <h2 className="text-lg font-bold">{t('scheduleRisk.title')}</h2>
        <p className="text-sm text-mute">{t('scheduleRisk.off')}</p>
        <Link className="btn inline-block text-sm" to="/admin/settings/data/values">{t('scheduleRisk.open_settings')}</Link>
      </section>
    );
  }
  if (!d.simulated) {
    return <section className="card p-4 text-sm text-mute" data-testid="sr-empty"><h2 className="mb-1 text-lg font-bold text-ink">{t('scheduleRisk.title')}</h2>{t('scheduleRisk.empty')}</section>;
  }
  const hist = d.histogram ?? [];
  const max = Math.max(1, ...hist.map((h) => h.count));
  const chance = d.chance_pct ?? null;
  const tone = chance === null ? 'text-mute' : chance >= 80 ? 'text-done' : chance >= 50 ? 'text-warn' : 'text-danger';
  const nm = (x: { name_en: string; name_ar?: string | null }) => (ar && x.name_ar ? x.name_ar : x.name_en);
  return (
    <section className="card space-y-4 p-4" data-testid="site-schedule-risk" aria-label={t('scheduleRisk.title')}>
      <header>
        <h2 className="text-lg font-bold">{t('scheduleRisk.title')}</h2>
        <p className="text-xs text-mute">{t('scheduleRisk.note', { runs: d.iterations ?? 0, tasks: d.open_tasks, best: d.settings.optimistic_pct, worst: d.settings.pessimistic_pct })}</p>
      </header>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="sr-percentiles">
        {(d.percentiles ?? []).map((p) => (
          <div key={p.pct} className="rounded-lg bg-card2 p-3" data-testid={`sr-p${p.pct}`}>
            <div className="text-xs text-mute">{t('scheduleRisk.p_label', { pct: p.pct })}</div>
            <div className="mono text-base font-bold">{p.date ?? '-'}</div>
            <div className="text-xs text-mute">{t('scheduleRisk.wd', { count: Math.ceil(p.wd) })}</div>
          </div>
        ))}
        <div className="rounded-lg bg-card2 p-3" data-testid="sr-likely">
          <div className="text-xs text-mute">{t('scheduleRisk.likely')}</div>
          <div className="mono text-base font-bold">{d.most_likely?.date ?? '-'}</div>
          <div className="text-xs text-mute">{t('scheduleRisk.wd', { count: Math.ceil(d.most_likely?.wd ?? 0) })}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-sm">
          <span className="font-semibold">{t('scheduleRisk.target')}</span>
          <input type="date" dir="ltr" className="input mt-1 block" value={target || d.target || ''} onChange={(e) => setTarget(e.target.value)} data-testid="sr-target" />
        </label>
        <p className={`text-sm font-semibold ${tone}`} data-testid="sr-chance">
          {chance === null ? t('scheduleRisk.no_target') : t('scheduleRisk.chance', { pct: chance })}
        </p>
      </div>
      <div>
        <h3 className="mb-1 text-sm font-semibold">{t('scheduleRisk.spread')}</h3>
        <div className="flex h-28 items-end gap-1" dir="ltr" role="img" aria-label={t('scheduleRisk.spread_alt', { min: d.min_wd ?? 0, max: d.max_wd ?? 0 })} data-testid="sr-histogram">
          {hist.map((h, i) => (
            <div key={i} className="flex-1 rounded-t bg-accent" style={{ height: `${Math.max(2, Math.round((h.count / max) * 100))}%` }} title={`${h.from_wd} - ${h.to_wd}: ${h.count}`} />
          ))}
        </div>
        <div className="mt-1 flex justify-between text-xs text-mute" dir="ltr"><span>{d.min_wd}</span><span>{t('scheduleRisk.axis')}</span><span>{d.max_wd}</span></div>
      </div>
      <div>
        <h3 className="mb-1 text-sm font-semibold">{t('scheduleRisk.critical')}</h3>
        <ul className="space-y-2">
          {(d.critical ?? []).map((c) => (
            <li key={c.task_id} data-testid={`sr-crit-${c.code}`}>
              <div className="flex items-center justify-between gap-2 text-sm">
                <Link className="font-semibold underline" to={`/sites/${siteId}?task=${c.task_id}`}>{c.code} · {nm(c)}</Link>
                <span className="mono text-mute">{c.pct}%</span>
              </div>
              <div className="mt-1 h-2 rounded bg-card2" aria-hidden="true"><div className="h-2 rounded bg-warn" style={{ width: `${Math.max(2, c.pct)}%` }} /></div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
