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
  const overBad = !Number.isInteger(v.overdue_after_days) || v.overdue_after_days < 1 || v.overdue_after_days > 365;
  const clockBad = v.clocks.some((c) => !c.register_key.trim() || !c.from_field.trim() || !c.to_field.trim() || !Number.isInteger(c.days) || c.days < 1 || c.days > 365);
  const allBad = pctBad || missBad || badPct(v.warn_at_pct) || overBad || clockBad;
  const setClock = (i: number, p: Partial<(typeof v.clocks)[number]>) => set({ clocks: v.clocks.map((c, j) => (j === i ? { ...c, ...p } : c)) });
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
      <div className="space-y-2" title={t('slaAlerts.warn_hint')}>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!can} data-testid="sla-warn" checked={v.warn_before_breach} onChange={(e) => set({ warn_before_breach: e.target.checked })} />
          {t('slaAlerts.warn')}
        </label>
        <p className="text-xs text-mute">{t('slaAlerts.warn_hint')}</p>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {t('slaAlerts.after')}
          <input type="number" min={1} max={100} className="input w-24" disabled={!can || !v.warn_before_breach} data-testid="sla-warn-pct" value={v.warn_at_pct}
            onChange={(e) => set({ warn_at_pct: Math.round(Number(e.target.value)) })} />
          %
        </label>
        {badPct(v.warn_at_pct) && <p role="alert" className="text-sm text-lateInk" data-testid="sla-warn-bad">{t('slaAlerts.pct_bad')}</p>}
      </div>
      <div className="space-y-2" title={t('slaAlerts.overdue_hint')}>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!can} data-testid="sla-overdue" checked={v.overdue_escalate} onChange={(e) => set({ overdue_escalate: e.target.checked })} />
          {t('slaAlerts.overdue')}
        </label>
        <p className="text-xs text-mute">{t('slaAlerts.overdue_hint')}</p>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {t('slaAlerts.overdue_after')}
          <input type="number" min={1} max={365} className="input w-24" disabled={!can || !v.overdue_escalate} data-testid="sla-overdue-days" value={v.overdue_after_days}
            onChange={(e) => set({ overdue_after_days: Math.round(Number(e.target.value)) })} />
        </label>
        {overBad && <p role="alert" className="text-sm text-lateInk" data-testid="sla-overdue-bad">{t('slaAlerts.days_bad')}</p>}
      </div>
      <div className="space-y-2" title={t('slaAlerts.clocks_hint')}>
        <h3 className="text-sm font-semibold">{t('slaAlerts.clocks')}</h3>
        <p className="text-xs text-mute">{t('slaAlerts.clocks_hint')}</p>
        {v.clocks.map((c, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2" data-testid={`sla-clock-${i}`}>
            <input className="input w-40" disabled={!can} aria-label={t('slaAlerts.clock_register')} placeholder={t('slaAlerts.clock_register')} value={c.register_key} onChange={(e) => setClock(i, { register_key: e.target.value })} />
            <input className="input w-40" disabled={!can} aria-label={t('slaAlerts.clock_from')} placeholder={t('slaAlerts.clock_from')} value={c.from_field} onChange={(e) => setClock(i, { from_field: e.target.value })} />
            <input className="input w-40" disabled={!can} aria-label={t('slaAlerts.clock_to')} placeholder={t('slaAlerts.clock_to')} value={c.to_field} onChange={(e) => setClock(i, { to_field: e.target.value })} />
            <input type="number" min={1} max={365} className="input w-20" disabled={!can} aria-label={t('slaAlerts.clock_days')} value={c.days} onChange={(e) => setClock(i, { days: Math.round(Number(e.target.value)) })} />
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" disabled={!can} checked={c.enabled !== false} onChange={(e) => setClock(i, { enabled: e.target.checked })} />{t('slaAlerts.clock_on')}</label>
            {can && <button type="button" className="btn" data-testid={`sla-clock-del-${i}`} onClick={() => set({ clocks: v.clocks.filter((_, j) => j !== i) })}>{t('common.remove')}</button>}
          </div>
        ))}
        {clockBad && <p role="alert" className="text-sm text-lateInk" data-testid="sla-clock-bad">{t('slaAlerts.clock_bad')}</p>}
        {can && v.clocks.length < 20 && (
          <button type="button" className="btn" data-testid="sla-clock-add" onClick={() => set({ clocks: [...v.clocks, { register_key: '', from_field: '', to_field: '', days: 30, enabled: true }] })}>{t('slaAlerts.clock_add')}</button>
        )}
      </div>
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="sla-save" disabled={!f || allBad} onClick={() => setOpen(true)}>{t('common.save')}</button>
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
