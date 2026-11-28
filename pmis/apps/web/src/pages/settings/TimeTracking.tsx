import { Timer } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetTimeSettings, useTimeSettings } from '@/api/timeTracking';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; edit_days: number; max_day_minutes: number };

/**
 * Settings > Workflow > Time tracking (N-056; migration 0830, contract 0.15.830). Off by default. When on, each person can run a timer on a task or add time by hand, and reads
 * their own weekly timesheet. Nobody reads another person's time. A System Admin changes it with a reason and a step-up (audited).
 */
export function TimeTrackingSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useTimeSettings(), set = useSetTimeSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="time-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, edit_days: cur.edit_days, max_day_minutes: cur.max_day_minutes };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const valid = Number.isInteger(v.edit_days) && v.edit_days >= 1 && v.edit_days <= 90 && Number.isInteger(v.max_day_minutes) && v.max_day_minutes >= 60 && v.max_day_minutes <= 1440;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
  return (
    <section className="card space-y-4 p-4" data-testid="page-time-tracking">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Timer size={16} aria-hidden />{t('time.title')}</h2>
        <p className="text-sm text-mute">{t('time.note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="time-enabled" disabled={ro} checked={v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('time.enabled')}</span><span className="block text-xs text-mute">{t('time.enabled_note')}</span></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="block text-sm font-semibold" htmlFor="tt-days">{t('time.edit_days')}</label>
          <input id="tt-days" type="number" min={1} max={90} className="input mt-1 w-full" data-testid="time-edit-days" disabled={ro} value={Number.isNaN(v.edit_days) ? '' : v.edit_days} onChange={(e) => patch({ edit_days: num(e.target.value) })} />
          <p className="mt-1 text-xs text-mute">{t('time.edit_days_note')}</p></div>
        <div><label className="block text-sm font-semibold" htmlFor="tt-max">{t('time.max_day')}</label>
          <input id="tt-max" type="number" min={60} max={1440} className="input mt-1 w-full" data-testid="time-max-day" disabled={ro} value={Number.isNaN(v.max_day_minutes) ? '' : v.max_day_minutes} onChange={(e) => patch({ max_day_minutes: num(e.target.value) })} />
          <p className="mt-1 text-xs text-mute">{t('time.max_day_note')}</p></div>
      </div>
      {!valid && <p className="text-sm text-lateInk" role="alert" data-testid="time-invalid">{t('time.invalid')}</p>}
      <p className="text-xs text-mute" data-testid="time-updated">
        {cur.updated_by && cur.updated_at ? t('time.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('time.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="time-readonly">{t('time.readonly')}</p>
        : <button className="btn btn-accent" data-testid="time-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && valid && !ro} needsReason label={t('time.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="time-dialog" title={t('time.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="time-confirm">{t('time.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
