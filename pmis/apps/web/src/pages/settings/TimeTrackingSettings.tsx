import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { TIME_TRACKING_SEED, type UiTimeTracking } from '@/api/timeTracking';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

const FLAGS = ['allow_timer', 'billable_flag', 'require_note'] as const;

/**
 * Administration > Settings > Screens > Time tracking (ENG-12): the switch of the weekly timesheet (off by default) and its rules. Saved with a reason,
 * If-Match and an audit row like the other interface features (ui.features, section time_tracking).
 */
export function TimeTrackingSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiTimeTracking | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="tts-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { time_tracking?: Partial<UiTimeTracking> };
  const v: UiTimeTracking = f ?? { ...TIME_TRACKING_SEED, ...saved.time_tracking };
  const num = (k: 'max_hours_per_day' | 'lock_days' | 'edit_days', min: number, max: number) => (
    <label className="block text-sm font-semibold" title={k === 'edit_days' ? t('tts.edit_days_hint') : undefined}>{t(`tts.${k}`)}
      <input type="number" min={min} max={max} disabled={!can || !v.enabled} className="input mt-1 w-28 font-normal" data-testid={`tts-${k}`} value={v[k]}
        onChange={(e) => setF({ ...v, [k]: e.target.value === '' ? 0 : Number(e.target.value) })} />
      <span className="block text-xs font-normal text-mute">{t('rules.range', { min, max })}</span>
      <FieldErr errs={errs} path={`/sections/time_tracking/${k}`} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="page-tts">
      <div><h2 className="font-bold">{t('tts.title')}</h2><p className="text-sm text-mute">{t('tts.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="tts-enabled" checked={v.enabled} onChange={(e) => setF({ ...v, enabled: e.target.checked })} />
        {t('tts.enabled')}
      </label>
      {FLAGS.map((k) => (
        <label key={k} className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can || !v.enabled} data-testid={`tts-${k}`} checked={v[k]} onChange={(e) => setF({ ...v, [k]: e.target.checked })} />
          {t(`tts.${k}`)}
        </label>
      ))}
      <label className="block text-sm font-semibold">{t('tts.week_start')}
        <select disabled={!can || !v.enabled} className="input mt-1 w-40 font-normal" data-testid="tts-week-start" value={v.week_start} onChange={(e) => setF({ ...v, week_start: e.target.value as UiTimeTracking['week_start'] })}>
          {(['sat', 'sun', 'mon'] as const).map((d) => <option key={d} value={d}>{t(`tts.day_${d}`)}</option>)}
        </select>
      </label>
      {num('max_hours_per_day', 1, 24)}
      {num('lock_days', 0, 30)}
      {num('edit_days', 0, 365)}
      <p className="-mt-2 text-xs text-mute" data-testid="tts-edit-days-hint">{t('tts.edit_days_hint')}</p>
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="tts-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="tts-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="tts-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="tts-dialog" title={t('tts.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, time_tracking: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
