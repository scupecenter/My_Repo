import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { DUE_DATES_SEED, DUE_SOURCES, type UiDueDates } from '@/api/dueDates';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldAria } from '@/lib/fields';
import { FieldErr } from './Calendar';

/** Parse "7, 3, 1" into numbers; null when anything is not a whole number from 0 to 90 or there are more than 6. */
export function parseLeadDays(text: string): number[] | null {
  const parts = text.split(',').map((x) => x.trim()).filter((x) => x !== '');
  if (parts.length > 6 || parts.some((x) => !/^\d{1,2}$/.test(x) || Number(x) > 90)) return null;
  return parts.map(Number);
}

/**
 * The Due dates tab of the notifications and alerts screen (R3, migration 9885). One switch, the days before, and one switch per source. Off by default.
 * Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section due_dates).
 * The tab is wired into the screen by the owner of that screen; this file only holds the content.
 */
export function DueDatesTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiDueDates | null>(null);
  const [leadText, setLeadText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="due-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { due_dates?: Partial<UiDueDates> };
  const v: UiDueDates = f ?? { ...DUE_DATES_SEED, ...saved.due_dates };
  const set = (p: Partial<UiDueDates>) => setF({ ...v, ...p });
  const text = leadText ?? v.lead_days.join(', ');
  const parsed = parseLeadDays(text);
  const bad = parsed === null;
  return (
    <section className="card space-y-4 p-4" data-testid="page-due-dates">
      <div><h2 className="font-bold">{t('dueDates.title')}</h2><p className="text-sm text-mute">{t('dueDates.note')}</p></div>
      <div className="space-y-2" title={t('dueDates.enabled_hint')}>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!can} data-testid="due-enabled" checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          {t('dueDates.enabled')}
        </label>
        <p className="text-xs text-mute">{t('dueDates.enabled_hint')}</p>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {t('dueDates.lead')}
          <input className="input w-40" disabled={!can || !v.enabled} data-testid="due-lead" value={text}
            onChange={(e) => { setLeadText(e.target.value); const p = parseLeadDays(e.target.value); if (p) setF({ ...v, lead_days: p }); else if (!f) setF({ ...v }); }}  {...fieldAria(errs, '/sections/due_dates/lead_days')}/>
        </label>
        <FieldErr errs={errs} path="/sections/due_dates/lead_days" />
        {bad && <p role="alert" className="text-sm text-lateInk" data-testid="due-lead-bad">{t('dueDates.lead_bad')}</p>}
      </div>
      <fieldset className="space-y-1">
        <legend className="text-sm font-semibold">{t('dueDates.sources')}</legend>
        {DUE_SOURCES.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can || !v.enabled} data-testid={`due-${k}`} checked={v[k]} onChange={(e) => set({ [k]: e.target.checked } as Partial<UiDueDates>)} />
            {t(`dueDates.${k}`)}
          </label>
        ))}
      </fieldset>
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="due-save" disabled={!f || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="due-discard" disabled={!f} onClick={() => { setF(null); setLeadText(null); }}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="due-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="due-dialog" title={t('dueDates.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, due_dates: v } as never, reason, version: q.data.version }, { onSuccess: () => { setOpen(false); setF(null); setLeadText(null); toast(t('settings.audited')); } })} />
      )}
    </section>
  );
}
