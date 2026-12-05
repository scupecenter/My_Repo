import { ChevronLeft, ChevronRight, Play, Square, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDecideTimeWeek, useStartTimer, useStopTimer, useTimeTeam, fmtHours, inEditWindow, shiftWeek, timerMinutes, useSaveTimeEntry, useVoidTimeEntry, useSubmitTimeWeek, useTimeTrackingSettings, useTimeWeek, weekDays, weekStartOf } from '@/api/timeTracking';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * My Work > Timesheet (ENG-12): the person's own week, hours per task and day, a timer, and submit for the week. Off until a System Admin switches it on
 * (Settings > Screens > Time tracking). A submitted or approved week is locked.
 */
export function Timesheet() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const cfg = useTimeTrackingSettings();
  const [offset, setOffset] = useState(0);
  const start = shiftWeek(weekStartOf(today(), cfg.week_start), offset);
  const q = useTimeWeek(start, cfg.enabled);
  const save = useSaveTimeEntry(start), voidEntry = useVoidTimeEntry(start), submit = useSubmitTimeWeek(start);
  const startT = useStartTimer(start), stopT = useStopTimer(start);
  const [task, setTask] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const run = (p: Promise<unknown>) => { setErr(null); p.catch((e) => setErr(errText(e, t))); };
  const head = <PageHeader title={t('tt.title')} subtitle={t('tt.subtitle')} testid="page-timesheet-head" settings="time_tracking" />;
  if (!cfg.enabled) return <>{head}<EmptyState title={t('tt.off')} hint={t('tt.off_hint')} testid="tt-off" /></>;
  if (q.isError) return <>{head}<ErrorState message={errText(q.error, t)} onRetry={() => void q.refetch()} /></>;
  if (!q.data) return <>{head}<LoadingSkeleton rows={4} testid="tt-loading" /></>;
  const w = q.data, days = weekDays(start), locked = w.state === 'submitted' || w.state === 'approved';
  const timer = w.timer;
  const cell = (id: string, day: string) => w.entries.find((e) => e.task_id === id && e.day === day)?.minutes ?? 0;
  const dayTotal = (day: string) => w.entries.filter((e) => e.day === day).reduce((a, e) => a + e.minutes, 0);
  const total = w.entries.reduce((a, e) => a + e.minutes, 0);
  const dayName = (d: string) => new Intl.DateTimeFormat(i18n.language, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
  const stop = () => {
    if (!timer) return;
    const minutes = timerMinutes(timer);
    run(stopT.mutateAsync(undefined).then(() => toast(t('tt.timer_stopped', { minutes }))));
  };
  const editable = (day: string) => !locked && inEditWindow(day, cfg.edit_days, today());
  const hasEntry = (id: string, day: string) => cell(id, day) > 0 || (timer?.task_id === id && day === today());
  const onVoid = (id: string, day: string) => run(voidEntry.mutateAsync({ task_id: id, day }).then(() => toast(t('tt.voided'))));
  const onCell = (id: string, day: string, raw: string) => {
    const hours = Number(raw.replace(',', '.'));
    if (raw.trim() === '' && cell(id, day) === 0) return;
    if (Number.isNaN(hours) || hours < 0) { setErr(t('tt.bad_hours')); return; }
    const minutes = Math.round(hours * 60);
    if (minutes === cell(id, day)) return;
    run(save.mutateAsync({ task_id: id, day, minutes, note: cfg.require_note ? note : undefined }));
  };
  return (
    <>
      {head}
      <section className="card space-y-3 p-4" data-testid="page-timesheet">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn px-2" aria-label={t('tt.prev')} data-testid="tt-prev" onClick={() => setOffset(offset - 1)}><ChevronLeft size={16} aria-hidden className="rtl:rotate-180" /></button>
          <span className="font-semibold" data-testid="tt-range">{dayName(days[0]!)} - {dayName(days[6]!)}</span>
          <button type="button" className="btn px-2" aria-label={t('tt.next')} data-testid="tt-next" onClick={() => setOffset(offset + 1)}><ChevronRight size={16} aria-hidden className="rtl:rotate-180" /></button>
          <span className="chip" data-testid="tt-state" data-state={w.state}>{t(`tt.state_${w.state}`)}</span>
          <span className="ms-auto text-sm font-semibold" data-testid="tt-total">{t('tt.week_total', { hours: fmtHours(total) })}</span>
        </div>
        {w.note && <p className="text-sm text-lateInk" data-testid="tt-return-note">{w.note}</p>}
        {cfg.allow_timer && (
          <div className="flex flex-wrap items-center gap-2" data-testid="tt-timer">
            {timer ? (
              <>
                <span className="text-sm" data-testid="tt-timer-running">{t('tt.timer_running', { task: w.tasks.find((x) => x.id === timer.task_id)?.code ?? '' })}</span>
                <button type="button" className="btn" data-testid="tt-timer-stop" onClick={() => stop()}><Square size={14} aria-hidden /> {t('tt.stop')}</button>
              </>
            ) : (
              <>
                <select className="input w-56" aria-label={t('tt.task')} data-testid="tt-timer-task" value={task} onChange={(e) => setTask(e.target.value)}>
                  <option value="">{t('tt.pick_task')}</option>
                  {w.tasks.map((x) => <option key={x.id} value={x.id}>{x.code} {x.title}</option>)}
                </select>
                <button type="button" className="btn" data-testid="tt-timer-start" disabled={!task || startT.isPending} onClick={() => run(startT.mutateAsync({ task_id: task, note: note || undefined }))}><Play size={14} aria-hidden /> {t('tt.start')}</button>
              </>
            )}
          </div>
        )}
        {cfg.require_note && !locked && (
          <label className="block text-sm font-semibold">{t('tt.note_label')}
            <input type="text" className="input mt-1 w-full max-w-md font-normal" data-testid="tt-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          </label>
        )}
        {w.tasks.length === 0 ? <EmptyState title={t('tt.no_tasks')} testid="tt-empty" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="tt-grid">
              <thead><tr><th scope="col" className="p-2 text-start">{t('tt.task')}</th>{days.map((d) => <th key={d} scope="col" className="p-2 text-center">{dayName(d)}</th>)}</tr></thead>
              <tbody>
                {w.tasks.map((x) => (
                  <tr key={x.id} data-testid={`tt-row-${x.code}`}>
                    <th scope="row" className="p-2 text-start font-normal"><span className="font-semibold">{x.code}</span> {x.title}</th>
                    {days.map((d) => (
                      <td key={d} className="p-1 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <input type="text" inputMode="decimal" className="input w-16 text-center" disabled={!editable(d)} aria-label={`${x.code} ${dayName(d)}`} data-testid={`tt-cell-${x.code}-${d}`}
                            title={!locked && !editable(d) ? t('tt.window_closed', { days: cfg.edit_days }) : undefined}
                            defaultValue={cell(x.id, d) ? String(cell(x.id, d) / 60) : ''} key={`${w.state}-${cell(x.id, d)}`} onBlur={(e) => onCell(x.id, d, e.target.value)} />
                          {editable(d) && hasEntry(x.id, d) && (
                            <button type="button" className="btn px-1 py-0.5" aria-label={t('tt.void_entry', { task: x.code, day: dayName(d) })} title={t('tt.void_hint')} data-testid={`tt-void-${x.code}-${d}`}
                              disabled={voidEntry.isPending} onClick={() => onVoid(x.id, d)}><X size={12} aria-hidden /></button>
                          )}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><th scope="row" className="p-2 text-start">{t('tt.day_total')}</th>{days.map((d) => <td key={d} className="p-2 text-center" data-testid={`tt-day-${d}`}>{fmtHours(dayTotal(d))}</td>)}</tr></tfoot>
            </table>
          </div>
        )}
        {err && <p role="alert" className="text-lateInk" data-testid="tt-error">{err}</p>}
        <div className="flex items-center gap-2">
          <button type="button" className="btn btn-accent" data-testid="tt-submit" disabled={locked || total === 0 || submit.isPending} onClick={() => run(submit.mutateAsync().then(() => toast(t('tt.submitted'))))}>{t('tt.submit')}</button>
          {locked && <span className="text-xs text-mute">{t('tt.locked')}</span>}
          {!locked && cfg.edit_days > 0 && <span className="text-xs text-mute" data-testid="tt-window-note">{t('tt.window_note', { days: cfg.edit_days })}</span>}
        </div>
      </section>
      <TeamWeeks />
    </>
  );
}

/** Submitted weeks of other people that the caller may see (the grant time.view; the database filters the rows) and may approve or return (approvals.approve). */
function TeamWeeks() {
  const { t } = useTranslation();
  const q = useTimeTeam(), decide = useDecideTimeWeek();
  const [note, setNote] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const rows = q.data?.items ?? [];
  if (rows.length === 0) return null;
  const act = (r: (typeof rows)[number], approve: boolean) => { setErr(null); decide.mutateAsync({ person_id: r.person_id, week_start: r.week_start, approve, note: note[r.person_id] }).catch((e) => setErr(errText(e, t))); };
  return (
    <section className="card mt-4 space-y-2 p-4" data-testid="tt-team">
      <h2 className="font-bold">{t('tt.team_title')}</h2>
      <ul className="space-y-2 text-sm">
        {rows.map((r) => (
          <li key={`${r.person_id}-${r.week_start}`} className="flex flex-wrap items-center gap-2" data-testid={`tt-team-${r.person_id}`} data-state={r.state}>
            <span className="font-semibold">{r.display_name}</span><span>{r.week_start}</span><span>{fmtHours(r.minutes)}</span><span className="chip">{t(`tt.state_${r.state}`)}</span>
            {r.state === 'submitted' && (
              <>
                <input type="text" className="input w-48" aria-label={t('tt.return_note')} placeholder={t('tt.return_note')} data-testid={`tt-team-note-${r.person_id}`} value={note[r.person_id] ?? ''} onChange={(e) => setNote({ ...note, [r.person_id]: e.target.value })} />
                <button type="button" className="btn btn-accent" data-testid={`tt-team-approve-${r.person_id}`} onClick={() => act(r, true)}>{t('tt.approve')}</button>
                <button type="button" className="btn" data-testid={`tt-team-return-${r.person_id}`} onClick={() => act(r, false)}>{t('tt.return')}</button>
              </>
            )}
          </li>
        ))}
      </ul>
      {err && <p role="alert" className="text-lateInk" data-testid="tt-team-error">{err}</p>}
    </section>
  );
}
