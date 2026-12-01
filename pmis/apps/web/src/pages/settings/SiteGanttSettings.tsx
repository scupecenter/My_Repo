import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { SITE_GANTT_SEED, type UiSiteGantt } from '@/api/uiSiteGantt';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Tables, card: the task Gantt of the site page (0.15.1458, migration 1458). `tasks` adds the Tasks layout to the site timeline card,
 * `critical_path` adds its Critical path switch. Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section
 * site_gantt). Both off by default. Display only.
 */
export function SiteGanttSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiSiteGantt | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="sg-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { site_gantt?: Partial<UiSiteGantt> };
  const v: UiSiteGantt = f ?? { ...SITE_GANTT_SEED, ...saved.site_gantt };
  return (
    <section className="card space-y-3 p-4" data-testid="page-site-gantt">
      <div><h2 className="font-bold">{t('ui.sg_title')}</h2><p className="text-sm text-mute">{t('ui.sg_note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="sg-tasks" checked={v.tasks} onChange={(e) => setF({ ...v, tasks: e.target.checked, critical_path: e.target.checked ? v.critical_path : false })} />
        {t('ui.sg_tasks')}
      </label>
      <FieldErr errs={errs} path="/sections/site_gantt/tasks" />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can || !v.tasks} data-testid="sg-critical" checked={v.critical_path} onChange={(e) => setF({ ...v, critical_path: e.target.checked })} />
        {t('ui.sg_critical')}
      </label>
      <FieldErr errs={errs} path="/sections/site_gantt/critical_path" />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="sg-record-lines" checked={v.record_lines} onChange={(e) => setF({ ...v, record_lines: e.target.checked })} />
        {t('ui.sg_record_lines')}
      </label>
      <FieldErr errs={errs} path="/sections/site_gantt/record_lines" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="sg-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="sg-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="sg-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sg-dialog" title={t('ui.sg_title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, site_gantt: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
