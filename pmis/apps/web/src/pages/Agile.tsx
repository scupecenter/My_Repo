import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ITEM_STATUSES as STATUSES, useAddSprintItem, useAgileSettings, useBacklog, useCreateSprint, useRemoveSprintItem, useSprintDetail, useSprintItemStatus, useSprintReport, useSprintSeries, useSprints, useSprintTransition, useVelocity } from '@/api/agile';
import { SprintCharts } from '@/components/SprintCharts';

const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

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
  const cfg = useAgileSettings().data;
  const backlog = useBacklog(regionId);
  const create = useCreateSprint(), move = useSprintTransition(), setItem = useSprintItemStatus(), addItem = useAddSprintItem(), removeItem = useRemoveSprintItem();
  const today = new Date().toISOString().slice(0, 10);
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState('');
  const [capacity, setCapacity] = useState('');
  const [points, setPoints] = useState<Record<string, string>>({});
  const endOn = end || addDays(start, (cfg?.default_length_days ?? 14) - 1);
  const live = detail.data?.sprint;
  const editable = live?.status === 'planned' || live?.status === 'active';
  const scopeLocked = live?.status === 'active' && cfg?.allow_scope_change_after_start === false;
  const err = (e: unknown) => (e ? <p role="alert" className="mt-1 text-sm text-lateInk" data-testid="agile-error">{t('agile.error')}</p> : null);

  return (
    <main className="p-4" data-testid="agile-page">
      <h1 className="text-xl font-semibold">{t('agile.title')}</h1>
      <p className="mt-1 text-sm text-mute">{t('agile.hint')}</p>
      {cfg?.enabled === false && <p className="mt-1 text-sm text-mute" data-testid="agile-off">{t('agile.off')}</p>}
      <p className="mt-1 text-xs"><Link className="underline" to="/admin/settings/workflow/sprints" data-testid="agile-settings-link">{t('agile.settings_link')}</Link></p>
      <label className="mt-3 flex items-center gap-2 text-sm">
        {t('agile.region')}
        <input className="input w-24" type="number" min={1} value={regionId} data-testid="agile-region"
          onChange={(e) => { setRegionId(Math.max(1, Number(e.target.value) || 1)); setSelected(null); }} />
      </label>

      {cfg?.enabled !== false && (
        <section aria-label={t('agile.plan')} className="mt-4 space-y-2" data-testid="agile-plan">
          <h2 className="font-semibold">{t('agile.plan')}</h2>
          <div className="flex flex-wrap items-end gap-2 text-sm">
            <label className="flex flex-col">{t('agile.name')}<input className="input" data-testid="agile-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
            <label className="flex flex-col">{t('agile.goal')}<input className="input" data-testid="agile-goal" value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={1000} /></label>
            <label className="flex flex-col">{t('agile.starts')}<input className="input" type="date" data-testid="agile-start" value={start} onChange={(e) => setStart(e.target.value)} /></label>
            <label className="flex flex-col">{t('agile.ends')}<input className="input" type="date" data-testid="agile-end" value={endOn} onChange={(e) => setEnd(e.target.value)} /></label>
            <label className="flex flex-col">{t('agile.capacity')}<input className="input w-24" type="number" min={1} data-testid="agile-capacity" value={capacity} onChange={(e) => setCapacity(e.target.value)} /></label>
            <button type="button" className="btn btn-accent" data-testid="agile-create" disabled={!name.trim() || !start || create.isPending}
              onClick={() => create.mutate({ name: name.trim(), ...(goal.trim() ? { goal: goal.trim() } : {}), region_id: regionId, starts_on: start, ends_on: endOn, ...(capacity ? { capacity_points: Number(capacity) } : {}), reason: t('agile.reason_create') },
                { onSuccess: (r) => { setName(''); setGoal(''); setCapacity(''); setEnd(''); setSelected(r.id); } })}>{t('agile.create')}</button>
          </div>
          {err(create.error)}
        </section>
      )}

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

      {selected && live && (
        <div className="mt-3 flex flex-wrap gap-2" data-testid="agile-actions">
          {live.status === 'planned' && <button type="button" className="btn" data-testid="agile-start-sprint" disabled={move.isPending} onClick={() => move.mutate({ id: live.id, to: 'active', reason: t('agile.reason_start') })}>{t('agile.start_sprint')}</button>}
          {live.status === 'active' && <button type="button" className="btn" data-testid="agile-complete-sprint" disabled={move.isPending} onClick={() => move.mutate({ id: live.id, to: 'completed', reason: t('agile.reason_complete') })}>{t('agile.complete_sprint')}</button>}
          {editable && <button type="button" className="btn" data-testid="agile-cancel-sprint" disabled={move.isPending} onClick={() => move.mutate({ id: live.id, to: 'cancelled', reason: t('agile.reason_cancel') })}>{t('agile.cancel_sprint')}</button>}
          {err(move.error)}
        </div>
      )}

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
          <SprintCharts days={series.data.days} />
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
              <li key={i.id} className="flex flex-wrap items-center gap-2" data-testid={`agile-item-${i.id}`}>
                <span className="mono">{i.site_code}</span><span>{i.task_name}</span>
                {editable ? (
                  <select className="input w-auto py-1 text-xs" data-testid={`agile-item-status-${i.id}`} aria-label={t('agile.item_status')} value={i.status}
                    onChange={(e) => setItem.mutate({ itemId: i.id, status: e.target.value, reason: t('agile.reason_move') })}>
                    {STATUSES.map((st) => <option key={st} value={st}>{t(`agile.item_${st}`)}</option>)}
                  </select>
                ) : <span className="chip bg-openBg text-openInk">{t(`agile.item_${i.status}`)}</span>}
                {editable ? (
                  <input className="input w-16 py-1 text-xs" type="number" min={1} max={100} aria-label={t('agile.points')} data-testid={`agile-item-points-${i.id}`} defaultValue={i.points}
                    onBlur={(e) => { const v = Number(e.target.value); if (v >= 1 && v <= 100 && v !== i.points) setItem.mutate({ itemId: i.id, points: v, reason: t('agile.reason_points') }); }} />
                ) : <span className="text-mute">{i.points} {t('agile.points')}</span>}
                {editable && !scopeLocked && <button type="button" className="text-mute underline" data-testid={`agile-item-remove-${i.id}`} disabled={removeItem.isPending} onClick={() => removeItem.mutate({ itemId: i.id, reason: t('agile.reason_remove') })}>{t('agile.remove')}</button>}
              </li>
            ))}
          </ul>
          {err(setItem.error ?? removeItem.error)}
        </section>
      )}

      {selected && editable && !scopeLocked && (
        <section aria-label={t('agile.backlog')} className="mt-4" data-testid="agile-backlog">
          <h2 className="font-semibold">{t('agile.backlog')}</h2>
          {!backlog.data?.items.length && <p className="text-sm text-mute" data-testid="agile-backlog-empty">{t('agile.backlog_empty')}</p>}
          <ul className="mt-2 space-y-1 text-sm">
            {(backlog.data?.items ?? []).slice(0, 50).map((b) => (
              <li key={b.task_id} className="flex flex-wrap items-center gap-2" data-testid={`agile-backlog-${b.task_id}`}>
                <span className="mono">{b.site_code}</span><span>{b.task_name}</span>{b.due_date && <span className="text-mute">{b.due_date}</span>}
                <input className="input w-16 py-1 text-xs" type="number" min={1} max={100} aria-label={t('agile.points')} data-testid={`agile-backlog-points-${b.task_id}`} value={points[b.task_id] ?? '3'}
                  onChange={(e) => setPoints({ ...points, [b.task_id]: e.target.value })} />
                <button type="button" className="btn text-xs" data-testid={`agile-backlog-add-${b.task_id}`} disabled={addItem.isPending}
                  onClick={() => addItem.mutate({ sprintId: selected, task_id: b.task_id, points: Math.min(100, Math.max(1, Number(points[b.task_id] ?? '3') || 3)), reason: t('agile.reason_add') })}>{t('agile.add')}</button>
              </li>
            ))}
          </ul>
          {err(addItem.error)}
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
