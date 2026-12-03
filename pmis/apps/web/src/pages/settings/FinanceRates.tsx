import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRoles } from '@/api/admin';
import { useFinanceRates, useSetFinanceRates } from '@/api/financeHub';
import type { FinanceRates as RatesBody } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';

type Row = RatesBody['rates'][number];

/**
 * Settings, Screens, Finance hub: the hourly rate per role (migration 1840). The rates price the time entries of the time tracking into the labor cost per site of
 * the budget table (totals only). A row is switched off, not deleted. Read only unless the caller can edit; saving needs a reason and is audited.
 */
export function FinanceRates() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useFinanceRates(), set = useSetFinanceRates();
  const roles = useRoles();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="fr-loading" />;
  const cur = rows ?? q.data.rates;
  const ro = !q.data.can_edit;
  const errs = fieldErrors(set.error);
  const bad = cur.some((r) => !Number.isFinite(r.hourly) || r.hourly < 0 || r.hourly > 1_000_000);
  const nameOf = (code: string) => { const r = roles.data?.find((x) => x.code === code); return r ? ((i18n.language === 'ar' && r.name_ar) || r.name_en) : code; };
  const free = (roles.data ?? []).filter((r) => !cur.some((x) => x.role === r.code));
  return (
    <section className="card space-y-3 p-4" data-testid="page-finance-rates">
      <h2 className="font-bold" title={t('frate.hint')}>{t('frate.title')}</h2>
      <p className="text-sm text-mute">{t('frate.note', { currency: q.data.currency })}</p>
      {cur.length === 0 && <p className="text-sm text-mute" data-testid="fr-empty">{t('frate.empty')}</p>}
      <ul className="space-y-2">
        {cur.map((r, i) => (
          <li key={r.role} className="flex flex-wrap items-center gap-2" data-testid={`fr-row-${r.role}`}>
            <span className="min-w-0 flex-1 truncate text-sm">{nameOf(r.role)}</span>
            <input type="number" min={0} disabled={ro} aria-label={t('frate.hourly')} className="input w-32" data-testid={`fr-hourly-${r.role}`} value={r.hourly}
              onChange={(e) => setRows(cur.map((x, k) => (k === i ? { ...x, hourly: Number(e.target.value) } : x)))} />
            <label className="flex items-center gap-1 text-sm"><input type="checkbox" disabled={ro} data-testid={`fr-active-${r.role}`} checked={r.active}
              onChange={(e) => setRows(cur.map((x, k) => (k === i ? { ...x, active: e.target.checked } : x)))} />{t('frate.active')}</label>
            {errs[`/rates/${i + 1}/hourly`] && <p role="alert" className="w-full text-xs text-lateInk">{t(`fieldError.${errs[`/rates/${i + 1}/hourly`]}`, { defaultValue: errs[`/rates/${i + 1}/hourly`] })}</p>}
          </li>
        ))}
      </ul>
      {!ro && (
        <label className="block text-sm font-semibold">{t('frate.add')}
          <select className="input ms-2 font-normal" data-testid="fr-add" value={pick} onChange={(e) => { const c = e.target.value; if (c) setRows([...cur, { role: c, hourly: 0, active: true }]); setPick(''); }}>
            <option value="">{t('registers.choose')}</option>
            {free.map((r) => <option key={r.code} value={r.code}>{nameOf(r.code)}</option>)}
          </select></label>
      )}
      {!ro && <button className="btn btn-accent" data-testid="fr-save" disabled={bad || !rows} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="fr-dialog" title={t('frate.title')} busy={set.isPending}
          error={set.isError && !Object.keys(errs).length ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data.version, body: { reason, rates: { rates: cur.map(({ role, hourly, active }) => ({ role, hourly, active })) } } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setRows(null); } })} />
      )}
    </section>
  );
}
