import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDueDateEscalation, useSaveDueDateEscalation, type DueDateEscalationInput } from '@/api/dueDateEscalation';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldAria } from '@/lib/fields';
import { FieldErr } from './Calendar';

const parseDays = (text: string): number[] | null => {
  const parts = text.split(',').map((x) => x.trim()).filter((x) => x !== '');
  if (parts.length < 1 || parts.length > 6 || parts.some((x) => !/^\d{1,2}$/.test(x) || Number(x) < 1 || Number(x) > 90)) return null;
  return parts.map(Number);
};

/** Settings > Alerts > Policy: the due-date overdue escalation policy (migration 9886, setting due_dates.escalation). Off by default; in-app only, email/push stay off; checked every hour. */
export function DueDateEscalationPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDueDateEscalation(), save = useSaveDueDateEscalation();
  const [f, setF] = useState<DueDateEscalationInput | null>(null);
  const [daysText, setDaysText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="dde-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const v: DueDateEscalationInput = f ?? {
    enabled: q.data.enabled, overdue_days: q.data.overdue_days, escalate_after_days: q.data.escalate_after_days,
    quiet_start: q.data.quiet_start, quiet_end: q.data.quiet_end,
    channels: { in_app: q.data.channels.in_app, email: false, push: false },
  };
  const set = (p: Partial<DueDateEscalationInput>) => setF({ ...v, ...p });
  const days = daysText ?? v.overdue_days.join(', ');
  const bad = parseDays(days) === null;
  const discard = () => { setF(null); setDaysText(null); };
  return (
    <section className="card space-y-4 p-4" data-testid="page-due-date-escalation">
      <div><h2 className="font-bold">{t('dueEscalation.title')}</h2><p className="text-sm text-mute">{t('dueEscalation.note')}</p></div>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="dde-enabled" checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        {t('dueEscalation.enabled')}
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">{t('dueEscalation.overdue_days')}
          <input className="input mt-1" data-testid="dde-overdue-days" value={days}
            onChange={(e) => { setDaysText(e.target.value); const p = parseDays(e.target.value); if (p) set({ overdue_days: p }); else if (!f) setF({ ...v }); }}  {...fieldAria(errs, '/overdue_days')}/>
          <FieldErr errs={errs} path="/overdue_days" /></label>
        <label className="text-sm">{t('dueEscalation.escalate_after_days')}
          <input className="input mt-1" type="number" min={0} max={90} data-testid="dde-escalate-after" value={v.escalate_after_days}
            onChange={(e) => set({ escalate_after_days: Number(e.target.value) })}  {...fieldAria(errs, '/escalate_after_days')}/>
          <FieldErr errs={errs} path="/escalate_after_days" /></label>
        <label className="text-sm">{t('dueEscalation.quiet_start')}
          <input className="input mt-1" type="number" min={0} max={23} data-testid="dde-quiet-start" value={v.quiet_start}
            onChange={(e) => set({ quiet_start: Number(e.target.value) })}  {...fieldAria(errs, '/quiet_start')}/>
          <FieldErr errs={errs} path="/quiet_start" /></label>
        <label className="text-sm">{t('dueEscalation.quiet_end')}
          <input className="input mt-1" type="number" min={0} max={23} data-testid="dde-quiet-end" value={v.quiet_end}
            onChange={(e) => set({ quiet_end: Number(e.target.value) })}  {...fieldAria(errs, '/quiet_end')}/>
          <FieldErr errs={errs} path="/quiet_end" /></label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="dde-in-app" checked={v.channels.in_app}
          onChange={(e) => set({ channels: { in_app: e.target.checked, email: false, push: false } })} />
        {t('dueEscalation.in_app')}
      </label>
      <p className="text-xs text-mute">{t('dueEscalation.external_off')}</p>
      {bad && <p role="alert" className="text-sm text-lateInk" data-testid="dde-bad">{t('dueEscalation.bad')}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="dde-save" disabled={!f || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="dde-discard" disabled={!f} onClick={discard}>{t('common.cancel')}</button>
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dde-dialog" title={t('dueEscalation.title')} busy={save.isPending}
          error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ ...v, reason, version: q.data.version }, { onSuccess: () => { setOpen(false); discard(); toast(t('settings.audited')); } })} />
      )}
    </section>
  );
}
