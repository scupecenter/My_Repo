import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { canEditDisplayDefaults } from '@/components/TableStandard';

/**
 * Settings > Screens > WBS: the complete WBS settings in their own clear screen (switch off by
 * default, levelling, near-critical days, maximum levelling moves, horizon weeks), saved through
 * the same guarded ui-features door with reason, If-Match and audit. Links open the WBS page,
 * the workflow editor and the task lists so planning stays connected.
 */
export function PmoWbsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting();
  const save = useSaveUiFeatures();
  const [f, setF] = useState<UiFeatures | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="pmo-wbs-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="pmo-wbs-settings-loading" />;
  const v: UiFeatures = f ?? { ...UI_FEATURES_SEED, ...q.data.sections };
  const w = v.pmo_wbs ?? { enabled: false };
  const setW = (patch: Partial<typeof w>) => setF({ ...v, pmo_wbs: { ...w, ...patch } });
  const num = (label: string, key: 'near_days' | 'max_moves' | 'horizon_weeks', min: number, max: number, def: number) => (
    <label className="block text-sm font-semibold">{t(label)}
      <input type="number" min={min} max={max} className="input mt-1 w-28 font-normal" disabled={!can || w.enabled !== true}
        data-testid={`pmo-wbs-set-${key}`} value={w[key] ?? def} onChange={(e) => setW({ [key]: Number(e.target.value) })} />
      <span className="block text-xs font-normal text-mute">{t('pmoWbsPage.range', { min, max })}</span>
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="page-pmo-wbs-settings">
      <div>
        <h2 className="font-bold">{t('ui.pmo_wbs_title')}</h2>
        <p className="text-sm text-mute">{t('ui.pmo_wbs_note')}</p>
        <p className="text-xs text-mute">{t('pmoWbsPage.off_by_default')}</p>
      </div>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!can} data-testid="pmo-wbs-set-enabled" checked={w.enabled === true} onChange={(e) => setW({ enabled: e.target.checked })} />
        {t('ui.pmo_wbs_enabled')}
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!can || w.enabled !== true} data-testid="pmo-wbs-set-levelling" checked={w.levelling_enabled !== false} onChange={(e) => setW({ levelling_enabled: e.target.checked })} />
        {t('ui.pmo_wbs_levelling')}
      </label>
      {num('ui.pmo_wbs_near', 'near_days', 0, 30, 5)}
      {num('ui.pmo_wbs_max_moves', 'max_moves', 1, 100, 20)}
      {num('ui.pmo_wbs_horizon', 'horizon_weeks', 1, 26, 12)}
      <div className="flex flex-wrap gap-2">
        <Link className="btn px-2 py-1 text-xs" to="/pmo-wbs" data-testid="pmo-wbs-set-page-link">{t('pmoWbsPage.title')}</Link>
        <Link className="btn px-2 py-1 text-xs" to="/admin/settings/workflow/editor" data-testid="pmo-wbs-set-workflow-link">{t('pmoWbsPage.workflow_link')}</Link>
        <Link className="btn px-2 py-1 text-xs" to="/workload" data-testid="pmo-wbs-set-tasks-link">{t('pmoWbsPage.tasks_link')}</Link>
      </div>
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="pmo-wbs-set-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="pmo-wbs-set-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="pmo-wbs-set-readonly">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pmo-wbs-set-dialog" title={t('ui.pmo_wbs_title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: v, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
