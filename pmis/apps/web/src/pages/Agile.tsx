import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSprintDetail, useSprintReport, useSprintSeries, useSprints, useVelocity } from '@/api/agile';

const STATUSES = ['todo', 'in_progress', 'in_review', 'blocked', 'done'] as const;

/**
 * FT-28/FT-29/FT-30 (4285): sprints of a region, the sprint report (committed/done/carried, scope change),
 * the daily burndown/burnup + cumulative-flow table (items per status per day) and velocity.
 * The series is a table, so it reads the same in EN/AR and with a screen reader; charts can layer on it later.
 */
export function Agile() {
  const { t } = useTranslation();
  const [regionId, setRegionId] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const sprints = useSprints(regionId);
  const detail = useSprintDetail(selected);
  const report = useSprintReport(selected);
  const series = useSprintSeries(selected);
  const velocity = useVelocity(regionId);
  const items = sprints.data?.items ?? [];

  return (
    <main className="p-4" data-testid="agile-page">
      <h1 className="text-xl font-semibold">{t('agile.title')}</h1>
      <p className="mt-1 text-sm text-mute">{t('agile.hint')}</p>
      <label className="mt-3 flex items-center gap-2 text-sm">
        {t('agile.region')}
        <input className="input w-24" type="number" min={1} value={regionId} data-testid="agile-region"
          onChange={(e) => { setRegionId(Math.max(1, Number(e.target.value) || 1)); setSelected(null); }} />
      </label>

      <section aria-label={t('agile.sprints')} className="mt-4">
        <h2 className="font-semibold">{t('agile.sprints')}</h2>
        {sprints.isLoading && <p className="text-sm text-mute">{t('agile.loading')}</p>}
        {!sprints.isLoading && items.length === 0 && <p className="text-sm text-mute" data-testid="agile-empty">{t('agile.empty')}</p>}
        <ul className="mt-2 space-y-1" data-testid="agile-sprint-list">
          {items.map((s) => (
            <li key={s.id}>
              <button type="button" className="btn w-full justify-between" data-testid={`agile-sprint-${s.id}`}
                aria-pressed={selected === s.id} onClick={() => setSelected(s.id)}>
                <span>{s.name} · {t(`agile.status_${s.status}`)}</span>
                <span className="text-xs text-mute">{s.starts_on} – {s.ends_on} · {s.done_points}/{s.scope_points} {t('agile.points')}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      {selected && report.data && (
        <section aria-label={t('agile.report')} className="mt-4" data-testid="agile-report">
          <h2 className="font-semibold">{t('agile.report')}: {report.data.sprint.name}</h2>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div><dt className="text-mute">{t('agile.committed')}</dt><dd data-testid="agile-committed">{report.data.committed_points}</dd></div>
            <div><dt className="text-mute">{t('agile.done')}</dt><dd data-testid="agile-done">{report.data.done_points} ({report.data.completion_pct}%)</dd></div>
            <div><dt className="text-mute">{t('agile.remaining')}</dt><dd>{report.data.remaining_points}</dd></div>
            <div><dt className="text-mute">{t('agile.carried')}</dt><dd>{report.data.carried_over_items}</dd></div>
            <div><dt className="text-mute">{t('agile.scope_added')}</dt><dd>{report.data.scope_added_points}</dd></div>
            <div><dt className="text-mute">{t('agile.scope_removed')}</dt><dd>{report.data.scope_removed_points}</dd></div>
          </dl>
        </section>
      )}

      {selected && series.data && (
        <section aria-label={t('agile.flow')} className="mt-4 overflow-x-auto" data-testid="agile-series">
          <h2 className="font-semibold">{t('agile.flow')}</h2>
          <table className="mt-2 text-sm">
            <thead>
              <tr>
                <th className="px-2 text-start">{t('agile.date')}</th>
                <th className="px-2">{t('agile.scope')}</th>
                <th className="px-2">{t('agile.done')}</th>
                <th className="px-2">{t('agile.remaining')}</th>
                {STATUSES.map((s) => <th key={s} className="px-2">{t(`agile.item_${s}`)}</th>)}
              </tr>
            </thead>
            <tbody>
              {series.data.days.map((d) => (
                <tr key={d.date} data-testid={`agile-day-${d.date}`}>
                  <td className="px-2">{d.date}</td>
                  <td className="px-2 text-center">{d.scope_points}</td>
                  <td className="px-2 text-center">{d.done_points}</td>
                  <td className="px-2 text-center">{d.remaining_points}</td>
                  {STATUSES.map((s) => <td key={s} className="px-2 text-center">{d[s]}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {selected && detail.data && (
        <section aria-label={t('agile.items')} className="mt-4" data-testid="agile-items">
          <h2 className="font-semibold">{t('agile.items')}</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {detail.data.items.map((i) => (
              <li key={i.id} className="flex flex-wrap gap-2">
                <span className="mono">{i.site_code}</span><span>{i.task_name}</span>
                <span className="chip bg-openBg text-openInk">{t(`agile.item_${i.status}`)}</span>
                <span className="text-mute">{i.points} {t('agile.points')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label={t('agile.velocity')} className="mt-4" data-testid="agile-velocity">
        <h2 className="font-semibold">{t('agile.velocity')}</h2>
        <p className="text-sm">{t('agile.velocity_average')}: <b>{velocity.data?.average_done_points ?? 0}</b> {t('agile.points')}</p>
        <ul className="mt-1 text-sm">
          {(velocity.data?.sprints ?? []).map((s) => <li key={s.sprint_id}>{s.name}: {s.done_points} {t('agile.points')}</li>)}
        </ul>
      </section>
    </main>
  );
}
