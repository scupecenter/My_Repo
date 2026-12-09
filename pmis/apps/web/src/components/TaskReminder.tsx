import { BellRing, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useClearTaskReminder, useSetTaskReminder, useTaskReminder } from '@/api/taskReminder';
import { fmtDateTime } from '@/lib/time';
import { errText } from './FormDialog';
import { ErrorState, LoadingSkeleton } from './States';

/** datetime-local wants `YYYY-MM-DDTHH:mm` in the local zone; the stored value is an instant. */
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * Features review C7 (0.15.9581): the caller's personal reminder on a task, in the task drawer. It is theirs alone, it changes
 * nothing on the task and it never blocks an approval; when the time comes an in-app notice (kind task_reminder) is written.
 */
export function TaskReminderPanel({ taskId }: { taskId: string }) {
  const { t, i18n } = useTranslation();
  const q = useTaskReminder(taskId);
  const set = useSetTaskReminder(taskId);
  const clear = useClearTaskReminder(taskId);
  const [at, setAt] = useState('');
  const [note, setNote] = useState('');
  const cur = q.data?.reminder;
  // Prefill the form from the saved reminder, and again when it changes (the adjust-during-render pattern).
  const stamp = cur ? `${cur.task_id}:${cur.updated_at}` : 'none';
  const [filledFor, setFilledFor] = useState('');
  if (filledFor !== stamp) { setFilledFor(stamp); setAt(cur ? toLocalInput(cur.remind_at) : ''); setNote(cur?.note ?? ''); }
  if (q.isLoading) return <LoadingSkeleton rows={2} testid="trem-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} message={q.isError ? errText(q.error, t) : undefined} testid="trem-error" />;
  const r = q.data.reminder;
  const err = set.isError ? set.error : clear.isError ? clear.error : null;
  const save = () => {
    const when = new Date(at);
    if (!at || Number.isNaN(when.getTime())) return;
    set.mutate({ remind_at: when.toISOString(), note: note.trim() || null });
  };
  return (
    <section aria-labelledby="dr-trem" data-testid="task-reminder">
      <h3 id="dr-trem" className="mb-1 flex items-center gap-1 font-semibold"><BellRing size={14} aria-hidden />{t('trem.title')}</h3>
      <p className="mb-2 text-sm text-mute">{t('trem.hint')}</p>
      {r ? (
        <div className="card p-3" data-testid="trem-current">
          <div className="flex flex-wrap items-center gap-2">
            <b data-testid="trem-at">{fmtDateTime(r.remind_at, i18n.language)}</b>
            {r.sent_at
              ? <span className="chip bg-openBg text-openInk" data-testid="trem-sent">{t('trem.sent')}</span>
              : <span className="chip bg-waitBg text-waitInk" data-testid="trem-waiting">{t('trem.waiting')}</span>}
            <button type="button" className="btn btn-ghost ms-auto" data-testid="trem-clear" disabled={clear.isPending} onClick={() => clear.mutate()}><Trash2 size={14} aria-hidden />{t('trem.clear')}</button>
          </div>
          {r.note && <p className="mt-1 whitespace-pre-wrap text-sm" data-testid="trem-note">{r.note}</p>}
        </div>
      ) : <p className="text-sm text-mute" data-testid="trem-none">{t('trem.none')}</p>}
      <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="block text-sm font-semibold">{t(r ? 'trem.move' : 'trem.at')}
          <input type="datetime-local" className="input mt-1 font-normal" data-testid="trem-input-at" value={at} onChange={(e) => setAt(e.target.value)} />
        </label>
        <label className="block text-sm font-semibold">{t('trem.note')}
          <input className="input mt-1 font-normal" data-testid="trem-input-note" maxLength={500} value={note} placeholder={t('trem.note_ph')} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="submit" className="btn" data-testid="trem-save" disabled={set.isPending || !at}><BellRing size={14} aria-hidden />{t(r ? 'trem.save_move' : 'trem.save')}</button>
      </form>
      {err && <p role="alert" className="mt-2 text-sm text-lateInk" data-testid="trem-error-msg">{errText(err, t)}</p>}
    </section>
  );
}
