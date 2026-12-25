import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useRowIds } from '@/lib/rowIds';
import { QueryFallback } from '@/components/States';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { FINANCE_HUB_SEED, FINANCE_WIDGETS, type FinanceWidget, type UiFinanceHub } from '@/api/financeHub';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldAria } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Administration > Settings > Screens > Finance hub: every Finance hub setting in one place. Which cards show on the page, after how many days a
 * disbursed, unsettled advance warns, and the two aging bounds of the open-invoice buckets. Saved with a reason, If-Match and an audit row, like the
 * other interface features (ui.features, section finance_hub).
 */
export function FinanceHubSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiFinanceHub | null>(null);
  const [open, setOpen] = useState(false);
  const agingIds = useRowIds((f ?? FINANCE_HUB_SEED).aging_days.length);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="fh-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const saved = q.data.sections as Partial<UiFeatures>;
  const base: UiFinanceHub = { ...FINANCE_HUB_SEED, ...saved.finance_hub, widgets: { ...FINANCE_HUB_SEED.widgets, ...saved.finance_hub?.widgets } };
  const v = f ?? base;
  const setNum = (key: 'settle_warn_days', raw: string) => setF({ ...v, [key]: Number(raw) });
  const setAging = (i: number, raw: string) => { const a = [...v.aging_days]; a[i] = Number(raw); setF({ ...v, aging_days: a }); };
  const addBand = () => { const a = [...v.aging_days]; a.push(Math.min(365, (a[a.length - 1] ?? 30) + 30)); setF({ ...v, aging_days: a }); };
  const dropBand = (i: number) => { agingIds.removeAt(i); setF({ ...v, aging_days: v.aging_days.filter((_, j) => j !== i) }); };
  return (
    <div className="space-y-4" data-testid="page-fh-settings">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('fhs.widgets_title')}</h2><p className="text-sm text-mute">{t('fhs.widgets_note')}</p></div>
        <SaveModelNote model="button" />
        {FINANCE_WIDGETS.map((k: FinanceWidget) => (
          <SwitchRow key={k} label={t(`fhs.widget_${k}`)} checked={v.widgets[k] ?? false} disabled={!can} testid={`fh-widget-${k}`} def={FINANCE_HUB_SEED.widgets[k]} onChange={(on) => setF({ ...v, widgets: { ...v.widgets, [k]: on } })} />
        ))}
      </section>
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('fhs.thresholds_title')}</h2><p className="text-sm text-mute">{t('fhs.thresholds_note')}</p></div>
        <label className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t('fhs.settle_warn_days')}</span>
          <input type="number" min={1} max={365} disabled={!can} data-testid="fh-settle-warn" className="input w-24" value={v.settle_warn_days} onChange={(e) => setNum('settle_warn_days', e.target.value)}  {...fieldAria(errs, '/sections/finance_hub/settle_warn_days')}/>
        </label>
        <FieldErr errs={errs} path="/sections/finance_hub/settle_warn_days" />
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="fh-aging-list">
          <span className="min-w-52">{t('fhs.aging_days')}</span>
          {v.aging_days.map((d, i) => (
            <span key={agingIds.ids[i]} className="flex items-center gap-1">
              <input type="number" min={1} max={365} disabled={!can} aria-label={t('fhs.aging_band', { n: i + 1 })} title={t('fhs.aging_band_hint')} data-testid={`fh-aging-${i}`} className="input w-24" value={d} onChange={(e) => setAging(i, e.target.value)}  {...fieldAria(errs, '/sections/finance_hub/aging_days')}/>
              {can && v.aging_days.length > 2 && <button type="button" className="btn" aria-label={t('fhs.aging_drop')} title={t('fhs.aging_drop')} data-testid={`fh-aging-drop-${i}`} onClick={() => dropBand(i)}>×</button>}
            </span>
          ))}
          {can && v.aging_days.length < 6 && <button type="button" className="btn" title={t('fhs.aging_add_hint')} data-testid="fh-aging-add" onClick={addBand}>{t('fhs.aging_add')}</button>}
        </div>
        <FieldErr errs={errs} path="/sections/finance_hub/aging_days" />
        <label className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t('fhs.match_tolerance')}</span>
          <input type="number" min={0} max={100} step="any" disabled={!can} data-testid="fh-tolerance" className="input w-24" value={v.match_tolerance_pct ?? 5} onChange={(e) => setF({ ...v, match_tolerance_pct: Number(e.target.value) })}  {...fieldAria(errs, '/sections/finance_hub/match_tolerance_pct')}/>
        </label>
        <FieldErr errs={errs} path="/sections/finance_hub/match_tolerance_pct" />
        <label className="flex items-center gap-2 text-sm" title={t('fhs.block_payment_hint')}>
          <input type="checkbox" disabled={!can} data-testid="fh-block-payment" checked={v.block_payment === true} onChange={(e) => setF({ ...v, block_payment: e.target.checked })}  {...fieldAria(errs, '/sections/finance_hub/block_payment')}/>
          {t('fhs.block_payment')}
        </label>
        <p className="text-xs text-mute">{t('fhs.block_payment_hint')}</p>
        <FieldErr errs={errs} path="/sections/finance_hub/block_payment" />
        <label className="flex items-center gap-2 text-sm" title={t('fhs.om_fac_retention_hint')}>
          <input type="checkbox" disabled={!can} data-testid="fh-om-fac-retention" checked={v.om_fac_retention === true} onChange={(e) => setF({ ...v, om_fac_retention: e.target.checked })}  {...fieldAria(errs, '/sections/finance_hub/om_fac_retention')} />
          {t('fhs.om_fac_retention')}
        </label>
        <p className="text-xs text-mute">{t('fhs.om_fac_retention_hint')}</p>
        <FieldErr errs={errs} path="/sections/finance_hub/om_fac_retention" />
      </section>
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="fh-save" data-sui-save="" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="fh-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="fh-read-only">{t('tstd.settings_read_only')}</p>}
      <UnsavedGuard scope="settings" dirty={!!f} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, finance_hub: v }, reason, version: q.data.version }, { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="fh-dialog" title={t('fhs.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, finance_hub: v }, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </div>
  );
}
