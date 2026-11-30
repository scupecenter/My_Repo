import { ChevronLeft, ChevronRight, Pencil, Play, Square, Timer, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMyTasks } from '@/api/hooks';
import { useAddTime, useStartTimer, useStopTimer, useTimeEntries, useTimeSettings, useUpdateTime, useVoidTime } from '@/api/timeTracking';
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
export function Timesheet() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const [start, setStart] = useState(() => weekStart(new Date()));
  const from = iso(start), to = iso(addDays(start, 6));
  const cfg = useTimeSettings();
  const enabled = cfg.data?.enabled === true;
  const q = useTimeEntries(from, to, enabled);
  const doNow = useMyTasks('do_now'), late = useMyTasks('late');
  const startM = useStartTimer(), stopM = useStopTimer(), addM = useAddTime(), updM = useUpdateTime(), voidM = useVoidTime();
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
