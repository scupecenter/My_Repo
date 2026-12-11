import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PMO_FINANCE_CURRENCIES, useAddPmoDisbursement, useAddPmoLedgerEntry, useCreatePmoFunding, usePmoCostClasses, usePmoFinanceSettings, usePmoFunding, usePmoFxRates, usePmoLedger, usePmoReconciliation, useSavePmoFinanceSettings, useSetPmoCostClass, useUpsertPmoFxRate } from '@/api/pmoFinance';
import { useFinanceBudget } from '@/api/financeHub';
import { useContractorCompanies } from '@/api/registers';
import { SitePicker } from '@/components/RegisterFields';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';

type Dlg =
  | { kind: 'settings' }
  | { kind: 'funding'; name: string; currency: string; committed: number; funder: string; site: string }
  | { kind: 'disburse'; id: string; amount: number; currency: string; date: string }
  | { kind: 'fx'; from: string; to: string; rate: number; date: string }
  | { kind: 'class'; scope: 'site' | 'party'; ref: string; cost_class: 'capex' | 'opex' }
  | { kind: 'entry'; source: 'invoice' | 'advance' | 'manual'; ref: string; date: string; amount: number; currency: string }
  | null;

/**
 * Settings > Screens > Finance hub: PMO finance (0.15.9613, migration 9613) — external funding, multi-currency,
 * CapEx/OpEx and ledger reconciliation. The finance settings, the funding sources with their disbursements, the FX
 * rates, the cost class of each budget line, and the ledger with its reconciliation. Every write needs a reason
 * and is audited; the PMO type is the PMO-13 setting and is only shown here, never changed.
 */
export function PmoFinanceSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoFinanceSettings(), save = useSavePmoFinanceSettings();
  const funding = usePmoFunding(), createFunding = useCreatePmoFunding(), disburse = useAddPmoDisbursement();
  const fx = usePmoFxRates(), upsertFx = useUpsertPmoFxRate();
  const classes = usePmoCostClasses(), setClass = useSetPmoCostClass();
  const ledger = usePmoLedger(), addEntry = useAddPmoLedgerEntry();
  const recon = usePmoReconciliation();
  const budget = useFinanceBudget();
  const companies = useContractorCompanies();
  const [base, setBase] = useState<string | null>(null);
  const [tol, setTol] = useState<number | null>(null);
  const [req, setReq] = useState<boolean | null>(null);
  const [dlg, setDlg] = useState<Dlg>(null);
  const [fname, setFname] = useState('');
  const [fcur, setFcur] = useState('USD');
  const [fcommitted, setFcommitted] = useState('');
  const [ffunder, setFfunder] = useState('');
  const [fsite, setFsite] = useState<{ id: string; code: string } | null>(null);
  const [fxFrom, setFxFrom] = useState('USD');
  const [fxTo, setFxTo] = useState('EUR');
  const [fxRate, setFxRate] = useState('');
  const [fxDate, setFxDate] = useState('2026-01-01');
  const [eSource, setESource] = useState<'invoice' | 'advance' | 'manual'>('manual');
  const [eRef, setERef] = useState('');
  const [eDate, setEDate] = useState('2026-11-21');
  const [eAmount, setEAmount] = useState('');
  const [eCur, setECur] = useState('LYD');
  if (!q.data) return <section className="card p-4" data-testid="page-pmo-finance"><QueryFallback queries={[q]} testid="pmf-loading" /></section>;
  const cur = q.data;
  const baseCur = base ?? cur.base_currency;
  const tolerance = tol ?? cur.match_tolerance_pct;
  const requireMatch = req ?? cur.require_invoice_match;
  const can = cur.can_edit;
  const errs = fieldErrors(save.error);
  const dirty = baseCur !== cur.base_currency || tolerance !== cur.match_tolerance_pct || requireMatch !== cur.require_invoice_match;
  const classOf = (scope: string, ref: string) => classes.data?.classes.find((c) => c.scope === scope && c.ref.toLowerCase() === ref.toLowerCase())?.cost_class ?? '';
  const submitDlg = (reason: string) => {
    if (!dlg) return;
    if (dlg.kind === 'settings') save.mutate({ version: cur.version, body: { reason, base_currency: baseCur, match_tolerance_pct: tolerance, require_invoice_match: requireMatch } }, { onSuccess: () => { toast(t('settings.audited')); setDlg(null); setBase(null); setTol(null); setReq(null); } });
    if (dlg.kind === 'funding') createFunding.mutate({ reason, name: dlg.name, currency: dlg.currency, committed_amount: dlg.committed, ...(dlg.funder ? { funder_party_id: dlg.funder } : {}), ...(dlg.site ? { site_id: dlg.site } : {}) }, { onSuccess: () => { toast(t('settings.audited')); setDlg(null); setFname(''); setFcommitted(''); setFfunder(''); setFsite(null); } });
    if (dlg.kind === 'disburse') disburse.mutate({ id: dlg.id, body: { reason, amount: dlg.amount, currency: dlg.currency, received_date: dlg.date } }, { onSuccess: () => { toast(t('settings.audited')); setDlg(null); } });
    if (dlg.kind === 'fx') upsertFx.mutate({ reason, from_currency: dlg.from, to_currency: dlg.to, rate: dlg.rate, effective_date: dlg.date }, { onSuccess: () => { toast(t('settings.audited')); setDlg(null); setFxRate(''); } });
    if (dlg.kind === 'class') setClass.mutate({ reason, scope: dlg.scope, ref: dlg.ref, cost_class: dlg.cost_class }, { onSuccess: () => { toast(t('settings.audited')); setDlg(null); } });
    if (dlg.kind === 'entry') addEntry.mutate({ reason, source: dlg.source, entry_ref: dlg.ref, entry_date: dlg.date, amount: dlg.amount, currency: dlg.currency }, { onSuccess: () => { toast(t('settings.audited')); setDlg(null); setERef(''); setEAmount(''); } });
  };
  const busy = save.isPending || createFunding.isPending || disburse.isPending || upsertFx.isPending || setClass.isPending || addEntry.isPending;
  return (
    <section className="card space-y-3 p-4" data-testid="page-pmo-finance">
      <h2 className="font-bold">{t('pmf.title')}</h2>
      <p className="text-sm text-mute">{t('pmf.note')}</p>
      <p className="text-sm text-mute">{t('pmf.pmo_type', { type: t(`pmoType.type_${cur.pmo_type}`) })}</p>

      <h3 className="font-semibold">{t('pmf.settings_title')}</h3>
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm font-semibold">{t('pmf.base_currency')}
          <select className="input mt-1 font-normal" data-testid="pmf-base-currency" disabled={!can} value={baseCur} onChange={(e) => setBase(e.target.value)}>
            {PMO_FINANCE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select></label>
        <label className="text-sm font-semibold">{t('pmf.tolerance')}
          <input type="number" min={0} max={100} className="input mt-1 w-24 font-normal" data-testid="pmf-tolerance" disabled={!can} value={tolerance} onChange={(e) => setTol(Number(e.target.value))} /></label>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" data-testid="pmf-require-match" disabled={!can} checked={requireMatch} onChange={(e) => setReq(e.target.checked)} />{t('pmf.require_match')}</label>
      </div>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <button className="btn btn-accent" data-testid="pmf-save" disabled={!can || !dirty} onClick={() => setDlg({ kind: 'settings' })}>{t('common.save')}</button>

      <h3 className="font-semibold">{t('pmf.funding_title')}</h3>
      {funding.data && funding.data.sources.length === 0 && <p className="text-sm text-mute" data-testid="pmf-funding-empty">{t('pmf.funding_empty')}</p>}
      <ul className="space-y-2">
        {(funding.data?.sources ?? []).map((s) => (
          <li key={s.id} className="text-sm" data-testid={`pmf-source-${s.id}`}>
            <span className="font-semibold">{s.name}</span> — {s.committed_amount} {s.currency} ({t(`pmf.status_${s.status}`)})
            {` · ${t('pmf.disbursed')}: ${s.disbursed ?? '-'} · ${t('pmf.remaining')}: ${s.remaining ?? '-'}`}
            {s.rates_missing && <span className="text-lateInk"> · {t('pmf.rates_missing')}</span>}
          </li>
        ))}
      </ul>
      {can && (
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm font-semibold">{t('pmf.source_name')}
            <input className="input mt-1 font-normal" data-testid="pmf-add-name" value={fname} onChange={(e) => setFname(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('pmf.currency')}
            <select className="input mt-1 font-normal" data-testid="pmf-add-currency" value={fcur} onChange={(e) => setFcur(e.target.value)}>
              {PMO_FINANCE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
          <label className="text-sm font-semibold">{t('pmf.committed')}
            <input type="number" min={0} className="input mt-1 w-32 font-normal" data-testid="pmf-add-committed" value={fcommitted} onChange={(e) => setFcommitted(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('pmf.funder')}
            <select className="input mt-1 font-normal" data-testid="pmf-add-funder" value={ffunder} onChange={(e) => setFfunder(e.target.value)}>
              <option value="">{t('registers.choose')}</option>
              {(companies.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <div className="text-sm font-semibold">{t('pmf.site')}
            <div className="mt-1 font-normal"><SitePicker value={fsite} onChange={(s) => setFsite(s)} /></div></div>
          <button className="btn btn-accent" data-testid="pmf-add-funding" disabled={!fname.trim() || !fcommitted} onClick={() => setDlg({ kind: 'funding', name: fname.trim(), currency: fcur, committed: Number(fcommitted), funder: ffunder, site: fsite?.id ?? '' })}>{t('pmf.add_funding')}</button>
        </div>
      )}

      <h3 className="font-semibold">{t('pmf.fx_title')}</h3>
      {fx.data && fx.data.rates.length === 0 && <p className="text-sm text-mute" data-testid="pmf-fx-empty">{t('pmf.fx_empty')}</p>}
      <ul className="space-y-2">
        {(fx.data?.rates ?? []).map((r) => (
          <li key={r.id} className="text-sm" data-testid={`pmf-rate-${r.id}`}>{r.from_currency} → {r.to_currency}: {r.rate} ({r.effective_date})</li>
        ))}
      </ul>
      {can && (
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm font-semibold">{t('pmf.from')}
            <select className="input mt-1 font-normal" data-testid="pmf-fx-from" value={fxFrom} onChange={(e) => setFxFrom(e.target.value)}>
              {PMO_FINANCE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
          <label className="text-sm font-semibold">{t('pmf.to')}
            <select className="input mt-1 font-normal" data-testid="pmf-fx-to" value={fxTo} onChange={(e) => setFxTo(e.target.value)}>
              {PMO_FINANCE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
          <label className="text-sm font-semibold">{t('pmf.rate')}
            <input type="number" min={0} step="any" className="input mt-1 w-32 font-normal" data-testid="pmf-fx-rate" value={fxRate} onChange={(e) => setFxRate(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('pmf.effective_date')}
            <input type="date" className="input mt-1 font-normal" data-testid="pmf-fx-date" value={fxDate} onChange={(e) => setFxDate(e.target.value)} /></label>
          <button className="btn btn-accent" data-testid="pmf-add-fx" disabled={!fxRate || fxFrom === fxTo} onClick={() => setDlg({ kind: 'fx', from: fxFrom, to: fxTo, rate: Number(fxRate), date: fxDate })}>{t('pmf.add_fx')}</button>
        </div>
      )}

      <h3 className="font-semibold">{t('pmf.class_title')}</h3>
      {budget.data && budget.data.lines.length === 0 && <p className="text-sm text-mute" data-testid="pmf-class-empty">{t('pmf.class_empty')}</p>}
      <ul className="space-y-2">
        {(budget.data?.lines ?? []).map((l) => (
          <li key={`${l.scope}:${l.ref}`} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`pmf-line-${l.scope}-${l.ref}`}>
            <span className="min-w-0 flex-1 truncate">{l.label}</span>
            <select className="input font-normal" data-testid={`pmf-class-${l.scope}-${l.ref}`} disabled={!can} value={classOf(l.scope, l.ref)} onChange={(e) => { const v = e.target.value as 'capex' | 'opex'; if (v) setDlg({ kind: 'class', scope: l.scope, ref: l.ref, cost_class: v }); }}>
              <option value="">{t('pmf.unclassified')}</option>
              <option value="capex">{t('pmf.capex')}</option>
              <option value="opex">{t('pmf.opex')}</option>
            </select>
          </li>
        ))}
      </ul>

      <h3 className="font-semibold">{t('pmf.ledger_title')}</h3>
      {ledger.data && !ledger.data.available && <p className="text-sm text-mute" data-testid="pmf-ledger-unavailable">{t('pmf.ledger_unavailable')}</p>}
      {ledger.data?.available && ledger.data.entries.length === 0 && <p className="text-sm text-mute" data-testid="pmf-ledger-empty">{t('pmf.ledger_empty')}</p>}
      <ul className="space-y-2">
        {(ledger.data?.available ? ledger.data.entries : []).map((e) => (
          <li key={e.id} className="text-sm" data-testid={`pmf-entry-${e.id}`}>{e.entry_ref} — {e.amount} {e.currency} ({t(`pmf.status_${e.status}`)}) · {t('pmf.matched')}: {e.matched_total}</li>
        ))}
      </ul>
      {can && (
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm font-semibold">{t('pmf.entry_source')}
            <select className="input mt-1 font-normal" data-testid="pmf-entry-source" value={eSource} onChange={(e) => setESource(e.target.value as typeof eSource)}>
              <option value="manual">{t('pmf.source_manual')}</option>
              <option value="invoice">{t('pmf.source_invoice')}</option>
              <option value="advance">{t('pmf.source_advance')}</option>
            </select></label>
          <label className="text-sm font-semibold">{t('pmf.entry_ref')}
            <input className="input mt-1 font-normal" data-testid="pmf-entry-ref" value={eRef} onChange={(e) => setERef(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('pmf.entry_date')}
            <input type="date" className="input mt-1 font-normal" data-testid="pmf-entry-date" value={eDate} onChange={(e) => setEDate(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('pmf.amount')}
            <input type="number" step="any" className="input mt-1 w-32 font-normal" data-testid="pmf-entry-amount" value={eAmount} onChange={(e) => setEAmount(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('pmf.currency')}
            <select className="input mt-1 font-normal" data-testid="pmf-entry-currency" value={eCur} onChange={(e) => setECur(e.target.value)}>
              {PMO_FINANCE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
          <button className="btn btn-accent" data-testid="pmf-add-entry" disabled={!eRef.trim() || !eAmount} onClick={() => setDlg({ kind: 'entry', source: eSource, ref: eRef.trim(), date: eDate, amount: Number(eAmount), currency: eCur })}>{t('pmf.add_entry')}</button>
        </div>
      )}
      {recon.data?.available && (
        <p className="text-sm text-mute" data-testid="pmf-recon">{t('pmf.recon', { matched: recon.data.totals.matched, partial: recon.data.totals.partial, unmatched: recon.data.totals.unmatched })}</p>
      )}

      {dlg && (
        <FormDialog open onClose={() => setDlg(null)} testid="pmf-dialog" title={t('pmf.title')} busy={busy}
          error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => submitDlg(reason)} />
      )}
    </section>
  );
}
