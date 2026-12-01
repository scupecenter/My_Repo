import { ChevronLeft, ChevronRight, Copy, Download, Play, Square } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { clearTimer, downloadTimeWeek, useDecideTimeWeek, useTimeSuggestions, useTimeTeam, fmtHours, readTimer, shiftWeek, startTimer, timerMinutes, useSaveTimeEntry, useSubmitTimeWeek, useTimeTrackingSettings, useTimeWeek, weekDays, weekStartOf, type TimeTask, type TimeWeek } from '@/api/timeTracking';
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
  const save = useSaveTimeEntry(start), submit = useSubmitTimeWeek(start);
  const [timer, setTimer] = useState(readTimer);
  const [task, setTask] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [extra, setExtra] = useState<TimeTask[]>([]);   // 0.15.1520 (item 8): suggested rows the person added; nothing is saved until hours are typed
  const [copying, setCopying] = useState(false);
  const sug = useTimeSuggestions(start, cfg.enabled);
  const run = (p: Promise<unknown>) => { setErr(null); p.catch((e) => setErr(errText(e, t))); };
  /* 0.15.1520 (item 9): copy the rows of last week (same tasks, same hours per weekday) through the normal save door; the server still refuses a locked week. */
  const copyLastWeek = () => {
    const prev = shiftWeek(start, -1);
    setCopying(true); setErr(null);
    api.get<TimeWeek>('/time/week', { query: { start: prev } })
      .then(async (w) => {
        let n = 0;
        for (const e of w.entries) {
          if (e.minutes <= 0) continue;
          const day = shiftWeek(e.day, 1);
          await save.mutateAsync({ task_id: e.task_id, day, minutes: e.minutes, note: e.note ?? undefined, billable: e.billable });
          n += 1;
        }
        toast(n > 0 ? t('tt.copy_done', { count: n }) : t('tt.copy_none'));
      })
      .catch((e) => setErr(errText(e, t)))
      .finally(() => setCopying(false));
  };
  const head = <PageHeader title={t('tt.title')} subtitle={t('tt.subtitle')} testid="page-timesheet-head" settings="time_tracking" />;
  if (!cfg.enabled) return <>{head}<EmptyState title={t('tt.off')} hint={t('tt.off_hint')} testid="tt-off" /></>;
  if (q.isError) return <>{head}<ErrorState message={errText(q.error, t)} onRetry={() => void q.refetch()} /></>;
  if (!q.data) return <>{head}<LoadingSkeleton rows={4} testid="tt-loading" /></>;
  const w = q.data, days = weekDays(start), locked = w.state === 'submitted' || w.state === 'approved';
  const rows = [...w.tasks, ...extra.filter((x) => !w.tasks.some((y) => y.id === x.id))];
  const marks = new Map((w.days ?? []).map((d) => [d.day, d]));
  const marked = (w.days ?? []).filter((d) => d.holiday || d.leave);
  const dayMark = (d: string) => {
    const m = marks.get(d);
    if (!m || (!m.weekend && !m.holiday && !m.leave)) return null;
    const label = m.holiday ? t('tt.day_holiday', { name: (i18n.language === 'ar' && m.holiday.name_ar) || m.holiday.name }) : m.leave ? t('tt.day_leave', { kind: t(`absence.kind_${m.leave}`, { defaultValue: m.leave }) }) : t('tt.day_weekend');
    return <div className="text-xs font-normal text-mute" data-testid={`tt-mark-${d}`} data-kind={m.holiday ? 'holiday' : m.leave ? 'leave' : 'weekend'}>{label}</div>;
  };
  const cell = (id: string, day: string) => w.entries.find((e) => e.task_id === id && e.day === day)?.minutes ?? 0;
  const dayTotal = (day: string) => w.entries.filter((e) => e.day === day).reduce((a, e) => a + e.minutes, 0);
  const total = w.entries.reduce((a, e) => a + e.minutes, 0);
  const dayName = (d: string) => new Intl.DateTimeFormat(i18n.language, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
  const stop = () => {
    if (!timer) return;
    const minutes = timerMinutes(timer), d = today();
    const total = cell(timer.task_id, d) + minutes;
    clearTimer(); setTimer(null);
    run(save.mutateAsync({ task_id: timer.task_id, day: d, minutes: total, note: cfg.require_note ? note : undefined }).then(() => toast(t('tt.timer_stopped', { minutes }))));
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
          <button type="button" className="btn" data-testid="tt-copy-last" disabled={locked || copying} onClick={copyLastWeek}><Copy size={14} aria-hidden /> {t('tt.copy_last')}</button>
          <button type="button" className="btn" data-testid="tt-export" onClick={() => run(downloadTimeWeek(start))}><Download size={14} aria-hidden /> {t('tt.export')}</button>
        </div>
        {marked.length > 0 && (
          <p className="rounded-md bg-waitBg p-2 text-sm text-waitInk" data-testid="tt-zero-marked">
            {t('tt.zero_marked', { days: marked.map((d) => dayName(d.day)).join(', ') })}
          </p>
        )}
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
                <button type="button" className="btn" data-testid="tt-timer-start" disabled={!task} onClick={() => { startTimer(task); setTimer(readTimer()); }}><Play size={14} aria-hidden /> {t('tt.start')}</button>
              </>
            )}
          </div>
        )}
        {cfg.require_note && !locked && (
          <label className="block text-sm font-semibold">{t('tt.note_label')}
            <input type="text" className="input mt-1 w-full max-w-md font-normal" data-testid="tt-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          </label>
        )}
        {rows.length === 0 ? <EmptyState title={t('tt.no_tasks')} testid="tt-empty" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="tt-grid">
              <thead><tr><th scope="col" className="p-2 text-start">{t('tt.task')}</th>{days.map((d) => <th key={d} scope="col" className="p-2 text-center">{dayName(d)}{dayMark(d)}</th>)}</tr></thead>
              <tbody>
                {rows.map((x) => (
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
        {!locked && (sug.data?.items ?? []).filter((x) => !rows.some((y) => y.id === x.id)).length > 0 && (
          <section aria-label={t('tt.suggestions_title')} className="space-y-1" data-testid="tt-suggestions">
            <h2 className="text-sm font-bold">{t('tt.suggestions_title')}</h2>
            <p className="text-xs text-mute">{t('tt.suggestions_hint')}</p>
            <ul className="space-y-1 text-sm">
              {(sug.data?.items ?? []).filter((x) => !rows.some((y) => y.id === x.id)).map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2" data-testid={`tt-sug-${x.code}`}>
                  <span><span className="font-semibold">{x.code}</span> {x.title}</span>
                  <span className="text-xs text-mute">{x.reasons.map((r) => t(`tt.reason_${r}`)).join(' · ')}</span>
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid={`tt-sug-add-${x.code}`} onClick={() => setExtra([...extra, { id: x.id, code: x.code, title: x.title }])}>{t('tt.add_row')}</button>
                </li>
              ))}
            </ul>
          </section>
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
