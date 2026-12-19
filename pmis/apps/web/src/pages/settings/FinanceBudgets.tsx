import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFixedListCodes } from '@/api/lists';
import { useFinanceBudgets, useSetFinanceBudgets } from '@/api/financeHub';
import { useContractorCompanies } from '@/api/registers';
import type { FinanceBudgets } from '@/api/types';
import { SitePicker } from '@/components/RegisterFields';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';

type Line = FinanceBudgets['lines'][number] & { label?: string };

/**
 * Settings, Screens, Finance hub: the planned budgets per site and per contractor or supplier (contract 0.15.673, migration 0673). The Finance hub
 * compares them with the actual cost of the Invoices register. Read only unless the caller can edit; saving needs a reason and is audited.
 */
export function FinanceBudgets() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useFinanceBudgets(), set = useSetFinanceBudgets();
  const companies = useContractorCompanies();
  const cats = useFixedListCodes('BudgetCategory', []);
  const [lines, setLines] = useState<Line[] | null>(null);
  const [open, setOpen] = useState(false);
  const [site, setSite] = useState<{ id: string; code: string } | null>(null);
  const [party, setParty] = useState('');
  if (!q.data) return <section className="card p-4" data-testid="page-finance-budgets"><QueryFallback queries={[q]} testid="fb-loading" /></section>;
  const cur = lines ?? (q.data.budgets.lines as Line[]);
  const currency = q.data.budgets.currency;
  const ro = !q.data.can_edit;
  const errs = fieldErrors(set.error);
  const bad = cur.some((l) => !Number.isFinite(l.planned) || l.planned < 0 || l.planned > 1e12);
  const nameOf = (l: Line) => l.label ?? (l.scope === 'party' ? companies.data?.find((c) => c.id === l.ref)?.name : undefined) ?? l.ref;
  const add = (l: Line) => { if (!cur.some((x) => x.scope === l.scope && x.ref === l.ref)) setLines([...cur, l]); };
  const body = (): FinanceBudgets => ({ currency, lines: cur.map(({ scope, ref, planned, note, category }) => ({ scope, ref, planned, ...(note ? { note } : {}), ...(category ? { category } : {}) })) });
  return (
    <section className="card space-y-3 p-4" data-testid="page-finance-budgets">
      <h2 className="font-bold">{t('fbudget.title')}</h2>
      <p className="text-sm text-mute">{t('fbudget.note', { currency })}</p>
      {cur.length === 0 && <p className="text-sm text-mute" data-testid="fb-empty">{t('fbudget.empty')}</p>}
      <ul className="space-y-2">
        {cur.map((l, i) => (
          <li key={`${l.scope}:${l.ref}`} className="flex flex-wrap items-center gap-2" data-testid={`fb-line-${l.scope}-${l.ref}`}>
            <span className="chip">{t(`fhub.budget_scope_${l.scope}`)}</span>
            <span className="min-w-0 flex-1 truncate text-sm">{nameOf(l)}</span>
            <input type="number" min={0} disabled={ro} aria-label={t('fbudget.planned')} className="input w-40" data-testid={`fb-planned-${l.scope}-${l.ref}`} value={l.planned}
              onChange={(e) => setLines(cur.map((x, k) => (k === i ? { ...x, planned: Number(e.target.value) } : x)))} />
            <select disabled={ro} aria-label={t('fbudget.category')} title={t('fbudget.category_hint')} className="input w-40" data-testid={`fb-category-${l.scope}-${l.ref}`} value={l.category ?? ''}
              onChange={(e) => setLines(cur.map((x, k) => (k === i ? { ...x, category: e.target.value || undefined } : x)))}>
              <option value="">{t('fbudget.no_category')}</option>
              {[...new Set([...(l.category ? [l.category] : []), ...cats])].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            {!ro && <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`fb-remove-${l.scope}-${l.ref}`} onClick={() => setLines(cur.filter((_, k) => k !== i))}>{t('common.remove')}</button>}
            {errs[`/budgets/lines/${i + 1}/ref`] && <p role="alert" className="w-full text-xs text-lateInk">{t(`fieldError.${errs[`/budgets/lines/${i + 1}/ref`]}`, { defaultValue: errs[`/budgets/lines/${i + 1}/ref`] })}</p>}
          </li>
        ))}
      </ul>
      {!ro && (
        <div className="flex flex-wrap items-end gap-4">
          <div className="text-sm font-semibold">{t('fbudget.add_site')}
            <div className="mt-1 font-normal"><SitePicker value={site} onChange={(s) => { if (s) { add({ scope: 'site', ref: s.id, planned: 0, label: s.code }); } setSite(null); }} /></div></div>
          <label className="text-sm font-semibold">{t('fbudget.add_party')}
            <select className="input mt-1 font-normal" data-testid="fb-add-party" value={party} onChange={(e) => { const c = companies.data?.find((x) => x.id === e.target.value); if (c) add({ scope: 'party', ref: c.id, planned: 0, label: c.name }); setParty(''); }}>
              <option value="">{t('registers.choose')}</option>
              {(companies.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
        </div>
      )}
      {!ro && <button className="btn btn-accent" data-testid="fb-save" disabled={bad || !lines} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="fb-dialog" title={t('fbudget.title')} busy={set.isPending}
          error={set.isError && !Object.keys(errs).length ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data.version, body: { reason, budgets: body() } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setLines(null); } })} />
      )}
    </section>
  );
}
