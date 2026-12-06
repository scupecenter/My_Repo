import { ChevronLeft, ChevronRight, Pencil, Play, Square, Timer, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMyTasks } from '@/api/hooks';
import { useAddTime, useStartTimerEntry, useStopTimerEntry, useTimeEntries, useTimeSettings, useUpdateTime, useVoidTime } from '@/api/timeTracking';
import type { TimeEntry } from '@/api/types';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
/** The week starts on Sunday. */
const weekStart = (d: Date) => addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -d.getDay());
export const fmtMinutes = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
export const sumMinutes = (xs: TimeEntry[]) => xs.reduce((a, e) => a + (e.minutes ?? 0), 0);

/**
 * My timesheet (N-056; contract 0.15.830). A timer on a task that a person starts and stops, time added by hand, and the week at a glance by task and day. Everything here is
 * the caller's own; nothing is started by itself. It is off until a System Admin turns it on in Settings, Workflow, Time tracking.
 */
export function MyTimesheet() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const [start, setStart] = useState(() => weekStart(new Date()));
  const from = iso(start), to = iso(addDays(start, 6));
  const cfg = useTimeSettings();
  const enabled = cfg.data?.enabled === true;
  const q = useTimeEntries(from, to, enabled);
  const doNow = useMyTasks('do_now'), late = useMyTasks('late');
  const startM = useStartTimerEntry(), stopM = useStopTimerEntry(), addM = useAddTime(), updM = useUpdateTime(), voidM = useVoidTime();
  const [task, setTask] = useState('');
  const [date, setDate] = useState(iso(new Date()));
  const [mins, setMins] = useState('');
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<{ id: string; minutes: string; note: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const entries = q.data ?? [];
  const running = entries.find((e) => e.running);
  useEffect(() => { if (!running) return; const h = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(h); }, [running]);

  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of [...(doNow.data?.items ?? []), ...(late.data?.items ?? [])]) m.set(x.id, `${x.site_code} · ${x.task_code} · ${ar && x.name_ar ? x.name_ar : x.name_en}`);
    return m;
  }, [doNow.data, late.data, ar]);
  const label = (id: string) => names.get(id) ?? t('time.task_other', { id: id.slice(0, 8) });
  const done = entries.filter((e) => !e.running);
  const days = Array.from({ length: 7 }, (_, i) => iso(addDays(start, i)));
  const tasksInWeek = [...new Set(done.map((e) => e.task_id))];
  const cell = (tid: string, d: string) => sumMinutes(done.filter((e) => e.task_id === tid && e.work_date === d));
  const fmtDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(ar ? 'ar' : 'en', { weekday: 'short', day: 'numeric', month: 'short' });
  const err = (m: { isError: boolean; error: unknown }) => (m.isError ? <p className="text-sm text-lateInk" role="alert">{errText(m.error, t)}</p> : null);

  if (!cfg.data) return <QueryFallback queries={[cfg]} testid="timesheet-loading" />;
  if (!enabled) {
    return (
      <div className="space-y-3" data-testid="page-timesheet">
        <h1 className="flex items-center gap-2 text-xl font-bold"><Timer size={20} aria-hidden />{t('time.sheet_title')}</h1>
        <p className="card p-4 text-sm text-mute" data-testid="timesheet-off">{t('time.off')}</p>
      </div>
    );
  }
  const runMin = running?.started_at ? Math.max(1, Math.ceil((now - new Date(running.started_at).getTime()) / 60000)) : 0;
  const options = [...names.entries()];
  return (
    <div className="space-y-4" data-testid="page-timesheet">
      <h1 className="flex items-center gap-2 text-xl font-bold"><Timer size={20} aria-hidden />{t('time.sheet_title')}</h1>
      <p className="text-sm text-mute">{t('time.sheet_note')}</p>

      <section className="card space-y-3 p-4" aria-label={t('time.timer')} data-testid="timer-box">
        {running ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold" data-testid="timer-task">{label(running.task_id)}</span>
            <span className="chip bg-waitBg text-waitInk" data-testid="timer-elapsed">{t('time.running', { time: fmtMinutes(runMin) })}</span>
            <Tip text={t('time.stop_tip')}><button className="btn btn-accent" data-testid="timer-stop" aria-label={t('time.stop')} disabled={stopM.isPending} onClick={() => stopM.mutate({}, { onSuccess: () => toast(t('time.stopped')) })}><Square size={14} aria-hidden />{t('time.stop')}</button></Tip>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[16rem] flex-1"><label className="block text-sm font-semibold" htmlFor="ts-task">{t('time.task')}</label>
              <select id="ts-task" className="input mt-1 w-full" data-testid="timer-task-select" value={task} onChange={(e) => setTask(e.target.value)}>
                <option value="">{t('time.pick_task')}</option>
                {options.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
              </select></div>
            <Tip text={t('time.start_tip')}><button className="btn btn-accent" data-testid="timer-start" aria-label={t('time.start')} disabled={!task || startM.isPending} onClick={() => startM.mutate({ task_id: task, work_date: iso(new Date()) }, { onSuccess: () => toast(t('time.started')) })}><Play size={14} aria-hidden />{t('time.start')}</button></Tip>
          </div>
        )}
        {err(startM)}{err(stopM)}
      </section>

      <section className="card space-y-3 p-4" aria-label={t('time.add')} data-testid="time-add-box">
        <h2 className="font-bold">{t('time.add')}</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[14rem] flex-1"><label className="block text-sm font-semibold" htmlFor="ta-task">{t('time.task')}</label>
            <select id="ta-task" className="input mt-1 w-full" data-testid="add-task" value={task} onChange={(e) => setTask(e.target.value)}>
              <option value="">{t('time.pick_task')}</option>
              {options.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
            </select></div>
          <div><label className="block text-sm font-semibold" htmlFor="ta-date">{t('time.date')}</label><input id="ta-date" type="date" className="input mt-1" data-testid="add-date" value={date} max={iso(new Date())} onChange={(e) => setDate(e.target.value)} /></div>
          <div><label className="block text-sm font-semibold" htmlFor="ta-min">{t('time.minutes')}</label><input id="ta-min" type="number" min={1} max={1440} className="input mt-1 w-28" data-testid="add-minutes" value={mins} onChange={(e) => setMins(e.target.value)} /></div>
          <div className="min-w-[10rem] flex-1"><label className="block text-sm font-semibold" htmlFor="ta-note">{t('time.note_label')}</label><input id="ta-note" maxLength={200} className="input mt-1 w-full" data-testid="add-note" value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <button className="btn" data-testid="add-save" disabled={!task || !date || !(Number(mins) >= 1 && Number(mins) <= 1440) || addM.isPending}
            onClick={() => addM.mutate({ task_id: task, work_date: date, minutes: Number(mins), note }, { onSuccess: () => { setMins(''); setNote(''); toast(t('time.added')); } })}>{t('time.add_btn')}</button>
        </div>
        {err(addM)}
      </section>

      <section className="card p-4" aria-label={t('time.week')} data-testid="week-box">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Tip text={t('time.prev_week')}><button className="btn" data-testid="week-prev" aria-label={t('time.prev_week')} onClick={() => setStart(addDays(start, -7))}>{ar ? <ChevronRight size={14} aria-hidden /> : <ChevronLeft size={14} aria-hidden />}</button></Tip>
          <b data-testid="week-range">{fmtDay(from)} – {fmtDay(to)}</b>
          <Tip text={t('time.next_week')}><button className="btn" data-testid="week-next" aria-label={t('time.next_week')} onClick={() => setStart(addDays(start, 7))}>{ar ? <ChevronLeft size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}</button></Tip>
          <button className="btn" data-testid="week-today" onClick={() => setStart(weekStart(new Date()))}>{t('time.this_week')}</button>
          <span className="ms-auto chip bg-lockBg text-lockInk" data-testid="week-total">{t('time.total', { time: fmtMinutes(sumMinutes(done)) })}</span>
        </div>
        {q.isLoading ? <QueryFallback queries={[q]} testid="week-loading" /> : tasksInWeek.length === 0 ? <p className="text-sm text-mute" data-testid="week-empty">{t('time.empty')}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="week-grid">
              <thead><tr><th className="p-2 text-start">{t('time.task')}</th>{days.map((d) => <th key={d} className="p-2 text-center">{fmtDay(d)}</th>)}<th className="p-2 text-center">{t('time.sum')}</th></tr></thead>
              <tbody>
                {tasksInWeek.map((tid) => (
                  <tr key={tid} className="border-t border-line" data-testid={`week-row-${tid}`}>
                    <td className="p-2">{label(tid)}</td>
                    {days.map((d) => <td key={d} className="p-2 text-center tabular-nums">{cell(tid, d) ? fmtMinutes(cell(tid, d)) : '–'}</td>)}
                    <td className="p-2 text-center font-semibold tabular-nums">{fmtMinutes(sumMinutes(done.filter((e) => e.task_id === tid)))}</td>
                  </tr>
                ))}
                <tr className="border-t border-line font-semibold"><td className="p-2">{t('time.day_total')}</td>{days.map((d) => { const m = sumMinutes(done.filter((e) => e.work_date === d)); return <td key={d} className="p-2 text-center tabular-nums">{m ? fmtMinutes(m) : '–'}</td>; })}<td className="p-2 text-center tabular-nums">{fmtMinutes(sumMinutes(done))}</td></tr>
              </tbody>
            </table>
          </div>
        )}
      </section>

      {done.length > 0 && (
        <section className="card p-4" aria-label={t('time.entries')} data-testid="entries-box">
          <h2 className="mb-2 font-bold">{t('time.entries')}</h2>
          <ul className="divide-y divide-line">
            {done.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 py-2 text-sm" data-testid={`entry-${e.id}`}>
                <span className="w-24 text-mute">{fmtDay(e.work_date)}</span>
                <span className="min-w-[10rem] flex-1">{label(e.task_id)}{e.note && <span className="block text-xs text-mute">{e.note}</span>}</span>
                {editing?.id === e.id ? (
                  <>
                    <input type="number" min={1} max={1440} className="input w-24" aria-label={t('time.minutes')} data-testid="edit-minutes" value={editing.minutes} onChange={(x) => setEditing({ ...editing, minutes: x.target.value })} />
                    <input maxLength={200} className="input w-48" aria-label={t('time.note_label')} data-testid="edit-note" value={editing.note} onChange={(x) => setEditing({ ...editing, note: x.target.value })} />
                    <button className="btn btn-accent" data-testid="edit-save" disabled={!(Number(editing.minutes) >= 1 && Number(editing.minutes) <= 1440)} onClick={() => updM.mutate({ id: e.id, minutes: Number(editing.minutes), note: editing.note }, { onSuccess: () => setEditing(null) })}>{t('common.save')}</button>
                    <button className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button>
                  </>
                ) : (
                  <>
                    <span className="tabular-nums font-semibold">{fmtMinutes(e.minutes ?? 0)}</span>
                    <Tip text={t('time.edit')}><button className="btn" aria-label={t('time.edit')} data-testid={`entry-edit-${e.id}`} onClick={() => setEditing({ id: e.id, minutes: String(e.minutes ?? ''), note: e.note })}><Pencil size={14} aria-hidden /></button></Tip>
                    <Tip text={t('time.remove')}><button className="btn" aria-label={t('time.remove')} data-testid={`entry-void-${e.id}`} disabled={voidM.isPending} onClick={() => voidM.mutate(e.id, { onSuccess: () => toast(t('time.removed')) })}><Trash2 size={14} aria-hidden /></button></Tip>
                  </>
                )}
              </li>
            ))}
          </ul>
          {err(updM)}{err(voidM)}
          <p className="mt-2 text-xs text-mute">{t('time.hidden_note')}</p>
        </section>
      )}
      <p className="text-xs text-mute"><Link className="underline" to="/my-work">{t('time.back')}</Link></p>
    </div>
  );
}

import { useDecideTimeWeek, useStartTimer, useStopTimer, useTimeTeam, fmtHours, shiftWeek, timerMinutes, useSaveTimeEntry, useSubmitTimeWeek, useTimeTrackingSettings, useTimeWeek, weekDays, weekStartOf } from '@/api/timeTracking';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';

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
  const save = useSaveTimeEntry(start), submit = useSubmitTimeWeek(start);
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
                        <input type="text" inputMode="decimal" className="input w-16 text-center" disabled={locked} aria-label={`${x.code} ${dayName(d)}`} data-testid={`tt-cell-${x.code}-${d}`}
                          defaultValue={cell(x.id, d) ? String(cell(x.id, d) / 60) : ''} key={`${w.state}-${cell(x.id, d)}`} onBlur={(e) => onCell(x.id, d, e.target.value)} />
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
