import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { SLA_ALERTS_SEED, type UiSlaAlerts } from '@/api/slaAlerts';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * The SLA tab of the notifications and alerts screen (SLA block, migration 1461). Short title, and every row is a switch with a clear description under it.
 * S1: a step still not started after a share of its SLA duration alerts the assignee and the Team Leads. S3: a started step that still lacks a required attachment alerts its holder.
 * Both off by default.
 * Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section sla_alerts).
 * The tab is wired into the screen by the owner of that screen; this file only holds the content.
 */
export function SlaTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiSlaAlerts | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="sla-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { sla_alerts?: Partial<UiSlaAlerts> };
  const v: UiSlaAlerts = f ?? { ...SLA_ALERTS_SEED, ...saved.sla_alerts };
  const set = (p: Partial<UiSlaAlerts>) => setF({ ...v, ...p });
  const badPct = (n: number) => !Number.isInteger(n) || n < 1 || n > 100;
  const pctBad = badPct(v.start_after_pct);
  const missBad = badPct(v.missing_after_pct);
  return (
    <section className="card space-y-4 p-4" data-testid="page-sla">
      <div><h2 className="font-bold">{t('slaAlerts.title')}</h2><p className="text-sm text-mute">{t('slaAlerts.note')}</p></div>
      <div className="space-y-2" title={t('slaAlerts.start_hint')}>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!can} data-testid="sla-start" checked={v.start_alert} onChange={(e) => set({ start_alert: e.target.checked })} />
          {t('slaAlerts.start')}
        </label>
        <p className="text-xs text-mute">{t('slaAlerts.start_hint')}</p>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {t('slaAlerts.after')}
          <input type="number" min={1} max={100} className="input w-24" disabled={!can || !v.start_alert} data-testid="sla-pct" value={v.start_after_pct}
            onChange={(e) => set({ start_after_pct: Math.round(Number(e.target.value)) })} />
          %
        </label>
        <FieldErr errs={errs} path="/sections/sla_alerts/start_after_pct" />
        {pctBad && <p role="alert" className="text-sm text-lateInk" data-testid="sla-pct-bad">{t('slaAlerts.pct_bad')}</p>}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can || !v.start_alert} data-testid="sla-assignee" checked={v.to_assignee} onChange={(e) => set({ to_assignee: e.target.checked })} />
          {t('slaAlerts.to_assignee')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can || !v.start_alert} data-testid="sla-leads" checked={v.to_leads} onChange={(e) => set({ to_leads: e.target.checked })} />
          {t('slaAlerts.to_leads')}
        </label>
      </div>
      <div className="space-y-2" title={t('slaAlerts.missing_hint')}>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!can} data-testid="sla-missing" checked={v.missing_attachment} onChange={(e) => set({ missing_attachment: e.target.checked })} />
          {t('slaAlerts.missing')}
        </label>
        <p className="text-xs text-mute">{t('slaAlerts.missing_hint')}</p>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {t('slaAlerts.after')}
          <input type="number" min={1} max={100} className="input w-24" disabled={!can || !v.missing_attachment} data-testid="sla-missing-pct" value={v.missing_after_pct}
            onChange={(e) => set({ missing_after_pct: Math.round(Number(e.target.value)) })} />
          %
        </label>
        <FieldErr errs={errs} path="/sections/sla_alerts/missing_after_pct" />
        {missBad && <p role="alert" className="text-sm text-lateInk" data-testid="sla-missing-bad">{t('slaAlerts.pct_bad')}</p>}
      </div>
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="sla-save" disabled={!f || pctBad || missBad} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="sla-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="sla-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sla-dialog" title={t('slaAlerts.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, sla_alerts: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
