import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveTechQueriesPolicy, useTechQueriesPolicy, type TechQueriesPolicyInput } from '@/api/techQueriesPolicy';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

const parseDays = (text: string): number[] | null => {
  const parts = text.split(',').map((x) => x.trim()).filter((x) => x !== '');
  if (parts.length < 1 || parts.length > 6 || parts.some((x) => !/^\d{1,2}$/.test(x) || Number(x) > 90)) return null;
  return parts.map(Number);
};

/** Settings > Alerts > Policy: the Technical Queries & Submittals SLA policy (migration 8104, setting tech_queries.policy). Off by default; in-app notices only, from the hourly policy tick. */
export function TechQueriesPolicyPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useTechQueriesPolicy(), save = useSaveTechQueriesPolicy();
  const [f, setF] = useState<TechQueriesPolicyInput | null>(null);
  const [warnText, setWarnText] = useState<string | null>(null);
  const [leadText, setLeadText] = useState<string | null>(null);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="tqp-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const v: TechQueriesPolicyInput = f ?? {
    enabled: q.data.enabled, review_sla_days: q.data.review_sla_days, warn_days: q.data.warn_days,
    block_linked_task: q.data.block_linked_task, expiry_lead_days: q.data.expiry_lead_days, open_statuses: q.data.open_statuses,
  };
  const set = (p: Partial<TechQueriesPolicyInput>) => setF({ ...v, ...p });
  const warn = warnText ?? v.warn_days.join(', ');
  const lead = leadText ?? v.expiry_lead_days.join(', ');
  const statuses = statusText ?? v.open_statuses.join(', ');
  const bad = parseDays(warn) === null || parseDays(lead) === null || statuses.split(',').map((x) => x.trim()).filter(Boolean).length < 1;
  const discard = () => { setF(null); setWarnText(null); setLeadText(null); setStatusText(null); };
  return (
    <section className="card space-y-4 p-4" data-testid="page-tech-queries-policy">
      <div><h2 className="font-bold">{t('techQueriesPolicy.title')}</h2><p className="text-sm text-mute">{t('techQueriesPolicy.note')}</p></div>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="tqp-enabled" checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        {t('techQueriesPolicy.enabled')}
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">{t('techQueriesPolicy.review_sla_days')}
          <input className="input mt-1" type="number" min={1} max={90} data-testid="tqp-sla-days" value={v.review_sla_days}
            onChange={(e) => set({ review_sla_days: Number(e.target.value) })} />
          <FieldErr errs={errs} path="/review_sla_days" /></label>
        <label className="text-sm">{t('techQueriesPolicy.warn_days')}
          <input className="input mt-1" data-testid="tqp-warn-days" value={warn}
            onChange={(e) => { setWarnText(e.target.value); const p = parseDays(e.target.value); if (p) set({ warn_days: p }); else if (!f) setF({ ...v }); }} />
          <FieldErr errs={errs} path="/warn_days" /></label>
        <label className="text-sm">{t('techQueriesPolicy.expiry_lead_days')}
          <input className="input mt-1" data-testid="tqp-lead-days" value={lead}
            onChange={(e) => { setLeadText(e.target.value); const p = parseDays(e.target.value); if (p) set({ expiry_lead_days: p }); else if (!f) setF({ ...v }); }} />
          <FieldErr errs={errs} path="/expiry_lead_days" /></label>
        <label className="text-sm">{t('techQueriesPolicy.open_statuses')}
          <input className="input mt-1" data-testid="tqp-open-statuses" value={statuses}
            onChange={(e) => { setStatusText(e.target.value); set({ open_statuses: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) }); }} />
          <FieldErr errs={errs} path="/open_statuses" /></label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="tqp-block" checked={v.block_linked_task} onChange={(e) => set({ block_linked_task: e.target.checked })} />
        {t('techQueriesPolicy.block_linked_task')}
      </label>
      {bad && <p role="alert" className="text-sm text-lateInk" data-testid="tqp-bad">{t('techQueriesPolicy.bad')}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="tqp-save" disabled={!f || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="tqp-discard" disabled={!f} onClick={discard}>{t('common.cancel')}</button>
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="tqp-dialog" title={t('techQueriesPolicy.title')} busy={save.isPending}
          error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ ...v, reason, version: q.data.version }, { onSuccess: () => { setOpen(false); discard(); toast(t('settings.audited')); } })} />
      )}
    </section>
  );
}
