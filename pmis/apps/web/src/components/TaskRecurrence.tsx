import { Repeat } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCreateRecurringRule, useDeleteRecurringRule, useRecurringRules, useRunRecurringRule, useSaveRecurringRule, type RecurringRule } from '@/api/recurringTasks';
import { DateInput } from './DateInput';
import { errText, FormDialog } from './FormDialog';
import { useToast } from './Toast';

type Freq = 'daily' | 'weekly' | 'monthly';
const DAYS = [1, 2, 3, 4, 5, 6, 7];

/**
 * FT-04 (contract 0.15.4265): "Repeat this task", in the task drawer. One rule per task. On its schedule the hourly tick resets the task to open once it is finished
 * (never while it is still open), with its dates moved forward and its checklist unticked. The server decides who may change it (`sites.edit` in the task's region).
 */
export function TaskRecurrencePanel({ taskId, canEdit }: { taskId: string; canEdit: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRecurringRules();
  const create = useCreateRecurringRule();
  const save = useSaveRecurringRule();
  const del = useDeleteRecurringRule();
  const run = useRunRecurringRule();
  const [dlg, setDlg] = useState<'edit' | 'remove' | null>(null);
  const [freq, setFreq] = useState<Freq>('weekly');
  const [interval, setInterval] = useState(1);
  const [weekdays, setWeekdays] = useState<number[]>([1]);
  const [dom, setDom] = useState(1);
  const [next, setNext] = useState('');
  const [active, setActive] = useState(true);
  if (!q.data) return null;
  const rule: RecurringRule | undefined = q.data.items.find((r) => r.task_id === taskId);
  const open = () => {
    setFreq(rule?.frequency ?? 'weekly'); setInterval(rule?.interval ?? 1); setWeekdays(rule?.weekdays?.length ? [...rule.weekdays] : [1]);
    setDom(rule?.day_of_month ?? 1); setNext(rule?.next_run_at ?? ''); setActive(rule?.active ?? true); setDlg('edit');
  };
  const bad = !next || !Number.isInteger(interval) || interval < 1 || interval > 30 || (freq === 'weekly' && weekdays.length === 0) || (freq === 'monthly' && (dom < 1 || dom > 31));
  const err = [create, save, del, run].find((m) => m.isError)?.error ?? null;
  const close = () => setDlg(null);
  const done = () => { toast(t('settings.audited')); close(); };
  const body = (reason: string) => ({
    task_id: taskId, frequency: freq, interval, next_run_at: next, active, reason,
    ...(freq === 'weekly' ? { weekdays: [...weekdays].sort() } : {}), ...(freq === 'monthly' ? { day_of_month: dom } : {}),
  });
  const summary = (r: RecurringRule): string => {
    if (r.frequency === 'weekly') return t('recur.weekly', { n: r.interval, days: (r.weekdays ?? []).map((d) => t(`recur.dow_${d}`)).join(', ') });
    if (r.frequency === 'monthly') return t('recur.monthly', { n: r.interval, day: r.day_of_month });
    return t('recur.daily', { n: r.interval });
  };
  return (
    <section aria-labelledby="dr-recur" className="mt-4" data-testid="task-recurrence">
      <h3 id="dr-recur" className="mb-1 flex items-center gap-1 font-semibold"><Repeat size={14} aria-hidden />{t('recur.title')}</h3>
      {!rule && <p className="text-sm text-mute" data-testid="recur-none">{t('recur.none')}</p>}
      {rule && (
        <div className="space-y-1 text-sm" data-testid="recur-rule">
          <p data-testid="recur-summary">{summary(rule)}</p>
          <p className="text-mute" data-testid="recur-next">{rule.active ? t('recur.next', { date: rule.next_run_at }) : t('recur.off')}</p>
          <p className="text-xs text-mute">{t('recur.note')}</p>
        </div>
      )}
      {canEdit && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className="btn" data-testid="recur-edit" onClick={open}>{rule ? t('recur.change') : t('recur.set')}</button>
          {rule && <button type="button" className="btn" data-testid="recur-run" disabled={run.isPending || !rule.active} onClick={() => run.mutate(rule.id, { onSuccess: () => toast(t('recur.ran')) })}>{t('recur.run')}</button>}
          {rule && <button type="button" className="btn" data-testid="recur-remove" onClick={() => setDlg('remove')}>{t('recur.remove')}</button>}
        </div>
      )}
      {err && dlg === null && <p role="alert" className="mt-2 text-sm text-lateInk" data-testid="recur-error">{errText(err, t)}</p>}
      {dlg === 'edit' && (
        <FormDialog open onClose={close} testid="recur-dialog" title={t('recur.title')} busy={create.isPending || save.isPending} disabled={bad} error={(rule ? save : create).isError ? errText((rule ? save : create).error, t) : null}
          onSubmit={(reason) => (rule ? save.mutate({ id: rule.id, version: rule.version, body: body(reason) }, { onSuccess: done }) : create.mutate(body(reason), { onSuccess: done }))}>
          <label className="block text-sm font-semibold">{t('recur.frequency')}
            <select className="input mt-1 font-normal" data-testid="recur-freq" value={freq} onChange={(e) => setFreq(e.target.value as Freq)}>
              <option value="daily">{t('recur.f_daily')}</option><option value="weekly">{t('recur.f_weekly')}</option><option value="monthly">{t('recur.f_monthly')}</option>
            </select></label>
          <label className="block text-sm font-semibold">{t('recur.every')}
            <input type="number" min={1} max={30} className="input mt-1 font-normal" data-testid="recur-interval" value={interval} onChange={(e) => setInterval(Number(e.target.value))} /></label>
          {freq === 'weekly' && (
            <fieldset className="flex flex-wrap gap-3 text-sm" data-testid="recur-weekdays">
              <legend className="font-semibold">{t('recur.weekdays')}</legend>
              {DAYS.map((d) => (
                <label key={d} className="flex items-center gap-1"><input type="checkbox" data-testid={`recur-dow-${d}`} checked={weekdays.includes(d)}
                  onChange={(e) => setWeekdays(e.target.checked ? [...weekdays, d] : weekdays.filter((x) => x !== d))} />{t(`recur.dow_${d}`)}</label>
              ))}
            </fieldset>
          )}
          {freq === 'monthly' && (
            <label className="block text-sm font-semibold">{t('recur.day_of_month')}
              <input type="number" min={1} max={31} className="input mt-1 font-normal" data-testid="recur-dom" value={dom} onChange={(e) => setDom(Number(e.target.value))} /></label>
          )}
          <label className="block text-sm font-semibold">{t('recur.next_run')}
            <DateInput className="input mt-1 font-normal" data-testid="recur-next-run" value={next} onChange={(e) => setNext(e.target.value)} /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="recur-active" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('recur.active')}</label>
          <p className="text-xs text-mute">{t('recur.note')}</p>
        </FormDialog>
      )}
      {dlg === 'remove' && rule && (
        <FormDialog open onClose={close} testid="recur-remove-dialog" title={t('recur.remove')} danger busy={del.isPending} error={del.isError ? errText(del.error, t) : null}
          onSubmit={(reason) => del.mutate({ id: rule.id, reason }, { onSuccess: done })}>
          <p className="text-sm">{t('recur.remove_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
