import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useState, type ReactNode } from 'react';
import { useFinanceBudget, useFinanceControls, useFinanceHubOutstanding, useFinanceHubSettings, useFinanceHubSummary, type FinanceHubSummary } from '@/api/financeHub';
import { PageHeader } from '@/components/PageHeader';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { PMO_FINANCE_CURRENCIES, useCreatePmoHubAllocation, useDisbursePmoHubAllocation, usePmoFunding, usePmoHubReport, useUpdatePmoHubAllocation } from '@/api/pmoFinance';
import { useProjectDirectory } from '@/api/projects';
import { EmptyState, LoadingSkeleton } from '@/components/States';
import { FINANCE_HUB_IDS, HubGrid, HubWidget, type HubWidgetDef } from '@/components/HubWidget';

function Stat({ label, value, testid, tone }: { label: string; value: ReactNode; testid: string; tone?: 'late' }) {
  return (
    <div className="flex items-baseline justify-between gap-2" data-testid={testid}>
      <span className="text-sm text-mute">{label}</span>
      <span className={`text-lg font-bold ${tone === 'late' ? 'text-lateInk' : ''}`}>{value}</span>
    </div>
  );
}

const fmtAmount = (n: number, lang: string) => new Intl.NumberFormat(lang === 'ar' ? 'ar-LY' : 'en-US', { maximumFractionDigits: 2 }).format(n);

/** Planned against actual cost per site and per contractor (0.15.673): the actual is the Invoices register, the planned is the setting finance.budgets. */
function BudgetCard() {
  const { t, i18n } = useTranslation();
  const q = useFinanceBudget();
  const r = q.data;
  if (!r || !r.available || r.lines.length === 0) return null;
  const cur = r.currency;
  return (
    <section className="card flex flex-col gap-2 p-4 md:col-span-2" data-testid="fh-card-budget" aria-labelledby="fh-c-budget">
      <h2 id="fh-c-budget" className="text-base font-bold" title={t('fhub.budget_hint')}>{t('fhub.budget_title')}</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="fh-budget-table">
          <caption className="sr-only">{t('fhub.budget_title')}</caption>
          <thead><tr className="text-start text-xs text-mute">
            <th className="p-1 text-start">{t('fhub.budget_for')}</th><th className="p-1 text-end">{t('fhub.budget_planned')}</th><th className="p-1 text-end">{t('fhub.budget_actual')}</th>
            <th className="p-1 text-end">{t('fhub.budget_paid')}</th><th className="p-1 text-end">{t('fhub.budget_variance')}</th><th className="p-1 text-end">{t('fhub.budget_used')}</th>
            <th className="p-1 text-end" title={t('fhub.ev_hint')}>{t('fhub.ev_progress')}</th><th className="p-1 text-end" title={t('fhub.ev_hint')}>{t('fhub.ev_ev')}</th>
            <th className="p-1 text-end" title={t('fhub.cpi_hint')}>{t('fhub.ev_cpi')}</th><th className="p-1 text-end" title={t('fhub.eac_hint')}>{t('fhub.ev_eac')}</th>
          </tr></thead>
          <tbody>
            {r.lines.map((l) => (
              <tr key={`${l.scope}:${l.ref}`} className="border-t border-line" data-testid={`fh-budget-row-${l.scope}-${l.ref}`}>
                <td className="p-1"><span className="chip me-1">{t(`fhub.budget_scope_${l.scope}`)}</span>{l.label}</td>
                <td className="p-1 text-end tnum">{fmtAmount(l.planned, i18n.language)}</td>
                <td className="p-1 text-end tnum">{fmtAmount(l.actual, i18n.language)}</td>
                <td className="p-1 text-end tnum">{fmtAmount(l.paid, i18n.language)}</td>
                <td className={`p-1 text-end tnum ${l.over ? 'font-bold text-lateInk' : ''}`} data-testid={`fh-budget-var-${l.scope}-${l.ref}`}>{fmtAmount(l.variance, i18n.language)}</td>
                <td className={`p-1 text-end tnum ${l.over ? 'font-bold text-lateInk' : ''}`}>{l.used_pct == null ? '—' : `${l.used_pct}%`}</td>
                <td className="p-1 text-end tnum">{l.progress_pct == null ? '—' : `${l.progress_pct}%`}</td>
                <td className="p-1 text-end tnum">{l.ev == null ? '—' : fmtAmount(l.ev, i18n.language)}</td>
                <td className={`p-1 text-end tnum ${l.cpi != null && l.cpi < 1 ? 'font-bold text-lateInk' : ''}`} data-testid={`fh-budget-cpi-${l.scope}-${l.ref}`}>{l.cpi == null ? '—' : l.cpi.toFixed(2)}</td>
                <td className={`p-1 text-end tnum ${l.eac != null && l.eac > l.planned ? 'font-bold text-lateInk' : ''}`} data-testid={`fh-budget-eac-${l.scope}-${l.ref}`}>{l.eac == null ? '—' : fmtAmount(l.eac, i18n.language)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-mute">{t('fhub.budget_note', { currency: cur })}</p>
    </section>
  );
}


type HubDlg =
  | { kind: 'allocate'; fundingSourceId: string; projectId: string; allocatedAmount: number; currency: string }
  | { kind: 'give'; allocationId: string; amount: number; currency: string; advanceRef: string | null; invoiceRef: string | null }
  | { kind: 'allocation-status'; allocationId: string; status: 'active' | 'closed' }
  | null;

interface FundingOption { id: string; name: string; currency: string; status: string }

/** The existing funding list (GET /pmo-finance/funding), read defensively: array or a named list inside it. */
function fundingOptions(data: unknown): FundingOption[] {
  const raw = Array.isArray(data) ? data
    : Array.isArray((data as { sources?: unknown })?.sources) ? (data as { sources: unknown[] }).sources
    : Array.isArray((data as { items?: unknown })?.items) ? (data as { items: unknown[] }).items
    : Array.isArray((data as { funding_sources?: unknown })?.funding_sources) ? (data as { funding_sources: unknown[] }).funding_sources
    : [];
  return raw.flatMap((x) => {
    const o = x as Partial<FundingOption> | null;
    return o && typeof o.id === 'string' && typeof o.currency === 'string'
      ? [{ id: o.id, name: typeof o.name === 'string' ? o.name : o.id.slice(0, 8), currency: o.currency, status: typeof o.status === 'string' ? o.status : 'active' }]
      : [];
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Central Financial Hub of the PMO (contract 12323): an allocation caps one project against
 * one funding source (chosen from the existing funding list), and only the Financial Advisor
 * gives expense money out of an allocation, optionally tied to an advance and/or an invoice.
 * The report is per project, per currency and per funding source, never summed across
 * currencies. The advisor position is assigned in Settings > Screens > Finance hub; every
 * write needs a reason (the dialog) and is audited. The allocation cap, the source balance
 * and advisor-only giving are enforced by the server.
 */
function CentralHubSection() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = usePmoHubReport();
  const funding = usePmoFunding();
  const directory = useProjectDirectory();
  const allocate = useCreatePmoHubAllocation();
  const give = useDisbursePmoHubAllocation();
  const updateAllocation = useUpdatePmoHubAllocation();
  const [dlg, setDlg] = useState<HubDlg>(null);
  const [allocSource, setAllocSource] = useState('');
  const [allocProject, setAllocProject] = useState('');
  const [allocAmount, setAllocAmount] = useState('');
  const [allocCurrency, setAllocCurrency] = useState('');
  const [expAllocation, setExpAllocation] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expAdvanceRef, setExpAdvanceRef] = useState('');
  const [expInvoiceRef, setExpInvoiceRef] = useState('');
  const r = q.data;
  const sources = fundingOptions(funding.data).filter((s) => s.status === 'active');
  const sourceRow = sources.find((s) => s.id === allocSource);
  // An allocation's currency is its funding source's currency; the field starts there.
  const currency = allocCurrency || sourceRow?.currency || 'LYD';
  const currencyOptions = [...new Set([...PMO_FINANCE_CURRENCIES, currency])];
  const projectLabel = (id: string) => {
    const pr = (directory.data?.projects ?? []).find((x) => x.id === id);
    return pr ? `${pr.code} · ${i18n.language === 'ar' && pr.name_ar ? pr.name_ar : pr.name_en}` : id.slice(0, 8);
  };
  const projectOptions = (directory.data?.projects ?? [])
    .filter((pr) => pr.is_active)
    .map((pr) => ({ id: pr.id, label: projectLabel(pr.id) }));
  const activeAllocations = (r?.allocations ?? []).filter((a) => a.status === 'active');
  const expRow = activeAllocations.find((a) => a.id === expAllocation);
  const overRemaining = Boolean(expRow && expAmount && Number(expAmount) > expRow.remaining);
  const advanceRef = expAdvanceRef.trim();
  const invoiceRef = expInvoiceRef.trim();
  const refsValid = (!advanceRef || UUID_RE.test(advanceRef)) && (!invoiceRef || UUID_RE.test(invoiceRef));
  const allocValid = Boolean(r?.can_edit && allocSource && allocProject && Number(allocAmount) > 0 && currency);
  const expValid = Boolean(r?.can_disburse && expAllocation && Number(expAmount) > 0 && refsValid);
  const busy = allocate.isPending || give.isPending || updateAllocation.isPending;
  const dlgError = allocate.isError ? errText(allocate.error, t)
    : give.isError ? errText(give.error, t)
    : updateAllocation.isError ? errText(updateAllocation.error, t) : null;
  const done = () => { toast(t('settings.audited')); setDlg(null); };
  const submitDlg = (reason: string) => {
    if (!dlg) return;
    if (dlg.kind === 'allocate') {
      allocate.mutate(
        { reason, funding_source_id: dlg.fundingSourceId, project_id: dlg.projectId, currency: dlg.currency, allocated_amount: dlg.allocatedAmount },
        { onSuccess: () => { done(); setAllocAmount(''); } },
      );
    } else if (dlg.kind === 'give') {
      give.mutate(
        { id: dlg.allocationId, body: { reason, amount: dlg.amount, currency: dlg.currency, advance_ref: dlg.advanceRef, invoice_ref: dlg.invoiceRef } },
        { onSuccess: () => { done(); setExpAmount(''); setExpAdvanceRef(''); setExpInvoiceRef(''); } },
      );
    } else {
      // Null keeps the current cap; only the status changes.
      updateAllocation.mutate({ id: dlg.allocationId, body: { reason, allocated_amount: null, status: dlg.status } }, { onSuccess: done });
    }
  };
  const money = (n: number | null, cur: string) => (n == null ? '—' : `${fmtAmount(n, i18n.language)} ${cur}`);
  return (
    <section className="card flex flex-col gap-3 p-4" data-testid="fh-central-hub" aria-labelledby="fh-central-title">
      <div>
        <h2 id="fh-central-title" className="text-base font-bold">{t('fhub.hub_title')}</h2>
        <p className="text-sm text-mute">{t('fhub.hub_note')}</p>
        {r && (
          <p className="text-sm" data-testid="fh-hub-advisor">
            {t('fhub.hub_advisor')}: <strong>{r.is_advisor ? t('fhub.hub_you_are_advisor') : t('fhub.hub_advisor_only_note')}</strong>
          </p>
        )}
      </div>
      {q.isError && <p role="alert" className="text-lateInk" data-testid="fh-hub-error">{errText(q.error, t)}</p>}
      {!q.isError && !r && <LoadingSkeleton rows={3} />}
      {r && (
        <>
          {r.totals.length > 0 && (
            <div className="grid gap-2 md:grid-cols-3" data-testid="fh-hub-totals">
              {r.totals.map((tot) => (
                <div key={tot.currency} data-testid={`fh-hub-total-${tot.currency}`}>
                  <Stat label={`${t('fhub.hub_total_allocated')} (${tot.currency})`} value={money(tot.allocated, tot.currency)} testid={`fh-hub-total-allocated-${tot.currency}`} />
                  <Stat label={`${t('fhub.hub_total_given')} (${tot.currency})`} value={money(tot.given, tot.currency)} testid={`fh-hub-total-given-${tot.currency}`} />
                  <Stat label={`${t('fhub.hub_remaining')} (${tot.currency})`} value={money(tot.remaining, tot.currency)} testid={`fh-hub-total-remaining-${tot.currency}`} tone={tot.remaining < 0 ? 'late' : undefined} />
                </div>
              ))}
            </div>
          )}
          {r.projects.length === 0
            ? <p className="text-sm text-mute" data-testid="fh-hub-empty">{t('fhub.hub_empty')}</p>
            : (
              <div className="overflow-x-auto">
                <div role="table" className="w-full text-sm" data-testid="fh-hub-table">
                  <div role="rowgroup"><div role="row" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }} className="text-start text-xs text-mute">
                    <div role="columnheader" className="p-1 text-start">{t('fhub.hub_project')}</div>
                    <div role="columnheader" className="p-1 text-end">{t('fhub.hub_allocated')}</div>
                    <div role="columnheader" className="p-1 text-end">{t('fhub.hub_given')}</div>
                    <div role="columnheader" className="p-1 text-end">{t('fhub.hub_remaining')}</div>
                    <div role="columnheader" className="p-1 text-end">{t('fhub.hub_allocations_count')}</div>
                    <div role="columnheader" className="p-1 text-end">{t('fhub.hub_disbursements_count')}</div>
                    <div role="columnheader" className="p-1 text-end">{t('fhub.hub_given_pct')}</div>
                  </div></div>
                  <div role="rowgroup">
                    {r.projects.map((pr) => (
                      <div role="row" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }} key={`${pr.project_id}:${pr.currency}`} className="border-t border-line" data-testid={`fh-hub-row-${pr.project_id}`}>
                        <div role="cell" className="p-1">{projectLabel(pr.project_id)} <span className="chip ms-1">{pr.currency}</span></div>
                        <div role="cell" className="p-1 text-end tnum" data-testid={`fh-hub-allocated-${pr.project_id}`}>{fmtAmount(pr.allocated, i18n.language)}</div>
                        <div role="cell" className="p-1 text-end tnum" data-testid={`fh-hub-given-${pr.project_id}`}>{fmtAmount(pr.given, i18n.language)}</div>
                        <div role="cell" className={`p-1 text-end tnum ${pr.remaining < 0 ? 'font-bold text-lateInk' : ''}`} data-testid={`fh-hub-remaining-${pr.project_id}`}>{fmtAmount(pr.remaining, i18n.language)}</div>
                        <div role="cell" className="p-1 text-end tnum">{pr.allocations}</div>
                        <div role="cell" className="p-1 text-end tnum">{pr.disbursements}</div>
                        <div role="cell" className="p-1 text-end tnum">{pr.allocated > 0 ? `${Math.round((pr.given / pr.allocated) * 1000) / 10}%` : '—'}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          <p className="text-xs text-mute">{t('fhub.hub_report_note')}</p>
          {r.sources.length > 0 && (
            <div className="overflow-x-auto">
              <h3 className="font-bold">{t('fhub.hub_sources_title')}</h3>
              <div role="table" className="w-full text-sm" data-testid="fh-hub-sources-table">
                <div role="rowgroup"><div role="row" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }} className="text-start text-xs text-mute">
                  <div role="columnheader" className="p-1 text-start">{t('fhub.hub_funding_source')}</div>
                  <div role="columnheader" className="p-1 text-end">{t('fhub.hub_committed')}</div>
                  <div role="columnheader" className="p-1 text-end">{t('fhub.hub_received')}</div>
                  <div role="columnheader" className="p-1 text-end">{t('fhub.hub_allocated')}</div>
                  <div role="columnheader" className="p-1 text-end">{t('fhub.hub_given')}</div>
                  <div role="columnheader" className="p-1 text-end">{t('fhub.hub_source_balance')}</div>
                </div></div>
                <div role="rowgroup">
                  {r.sources.map((s) => (
                    <div role="row" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }} key={s.id} className="border-t border-line" data-testid={`fh-hub-source-${s.id}`}>
                      <div role="cell" className="p-1">{s.name} <span className="chip ms-1">{s.currency}</span>
                        {s.rates_missing && <span className="text-xs font-bold text-lateInk"> · {t('fhub.hub_rates_missing')}</span>}</div>
                      <div role="cell" className="p-1 text-end tnum">{s.committed_amount == null ? '—' : fmtAmount(s.committed_amount, i18n.language)}</div>
                      <div role="cell" className="p-1 text-end tnum">{s.received == null ? '—' : fmtAmount(s.received, i18n.language)}</div>
                      <div role="cell" className="p-1 text-end tnum">{fmtAmount(s.allocated, i18n.language)}</div>
                      <div role="cell" className="p-1 text-end tnum">{fmtAmount(s.given, i18n.language)}</div>
                      <div role="cell" className={`p-1 text-end tnum ${s.balance != null && s.balance < 0 ? 'font-bold text-lateInk' : ''}`}>{s.balance == null ? '—' : fmtAmount(s.balance, i18n.language)}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          {r.allocations.length > 0 && (
            <div className="overflow-x-auto">
              <h3 className="font-bold">{t('fhub.hub_allocations_title')}</h3>
              <div role="table" className="w-full text-sm" data-testid="fh-hub-allocations-table">
                <div role="rowgroup"><div role="row" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }} className="text-start text-xs text-mute">
                  <div role="columnheader" className="p-1 text-start">{t('fhub.hub_project')}</div>
                  <div role="columnheader" className="p-1 text-start">{t('fhub.hub_funding_source')}</div>
                  <div role="columnheader" className="p-1 text-end">{t('fhub.hub_allocated')}</div>
                  <div role="columnheader" className="p-1 text-end">{t('fhub.hub_given')}</div>
                  <div role="columnheader" className="p-1 text-end">{t('fhub.hub_remaining')}</div>
                  <div role="columnheader" className="p-1 text-start">{t('fhub.hub_status')}</div>
                  <div role="columnheader" className="p-1 text-end">{t('fhub.hub_actions')}</div>
                </div></div>
                <div role="rowgroup">
                  {r.allocations.map((a) => (
                    <div role="row" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }} key={a.id} className="border-t border-line" data-testid={`fh-hub-allocation-${a.id}`}>
                      <div role="cell" className="p-1">{projectLabel(a.project_id)} <span className="chip ms-1">{a.currency}</span></div>
                      <div role="cell" className="p-1">{a.funding_source_name}</div>
                      <div role="cell" className="p-1 text-end tnum">{fmtAmount(a.allocated_amount, i18n.language)}</div>
                      <div role="cell" className="p-1 text-end tnum">{fmtAmount(a.given, i18n.language)}</div>
                      <div role="cell" className={`p-1 text-end tnum ${a.remaining < 0 ? 'font-bold text-lateInk' : ''}`}>{fmtAmount(a.remaining, i18n.language)}</div>
                      <div role="cell" className="p-1">{t(`fhub.hub_status_${a.status}`)}</div>
                      <div role="cell" className="p-1 text-end">
                        {a.status === 'active' && r.can_disburse && (
                          <button type="button" className="btn" data-testid={`fh-hub-give-${a.id}`} onClick={() => setExpAllocation(a.id)}>{t('fhub.hub_give_expense')}</button>
                        )}
                        {r.can_edit && (
                          <button type="button" className="btn ms-1" data-testid={`fh-hub-toggle-${a.id}`}
                            onClick={() => setDlg({ kind: 'allocation-status', allocationId: a.id, status: a.status === 'active' ? 'closed' : 'active' })}>
                            {t(a.status === 'active' ? 'fhub.hub_close_allocation' : 'fhub.hub_reopen_allocation')}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-2 border-t border-line pt-3" data-testid="fh-hub-allocate-form">
              <h3 className="font-bold">{t('fhub.hub_allocate_title')}</h3>
              {!r.can_edit && <p className="text-sm text-mute" data-testid="fh-hub-edit-only">{t('fhub.hub_allocate_advisor_admin_only')}</p>}
              <label className="block text-sm font-semibold">{t('fhub.hub_funding_source')}
                <select className="input mt-1 font-normal" data-testid="fh-hub-alloc-source" disabled={!r.can_edit} value={allocSource}
                  onChange={(e) => { setAllocSource(e.target.value); setAllocCurrency(sources.find((s) => s.id === e.target.value)?.currency ?? ''); }}>
                  <option value="">{t('fhub.hub_select_source')}</option>
                  {sources.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.currency}</option>)}
                </select>
              </label>
              {funding.isError && <p role="alert" className="text-xs text-lateInk" data-testid="fh-hub-funding-error">{errText(funding.error, t)}</p>}
              {!funding.isLoading && sources.length === 0 && <p className="text-xs text-mute" data-testid="fh-hub-no-sources">{t('fhub.hub_no_sources')}</p>}
              <label className="block text-sm font-semibold">{t('fhub.hub_project')}
                <select className="input mt-1 font-normal" data-testid="fh-hub-alloc-project" disabled={!r.can_edit} value={allocProject} onChange={(e) => setAllocProject(e.target.value)}>
                  <option value="">{t('fhub.hub_select_project')}</option>
                  {projectOptions.map((pr) => <option key={pr.id} value={pr.id}>{pr.label}</option>)}
                </select>
              </label>
              {projectOptions.length === 0 && <p className="text-xs text-mute" data-testid="fh-hub-no-projects">{t('fhub.hub_no_projects')}</p>}
              <label className="block text-sm font-semibold">{t('fhub.hub_amount_allocated')}
                <input type="number" min={0} step="any" className="input mt-1 font-normal" data-testid="fh-hub-alloc-amount" disabled={!r.can_edit} value={allocAmount} onChange={(e) => setAllocAmount(e.target.value)} />
              </label>
              <label className="block text-sm font-semibold">{t('fhub.hub_currency_label')}
                <select className="input mt-1 font-normal" data-testid="fh-hub-alloc-currency" disabled={!r.can_edit} value={currency} onChange={(e) => setAllocCurrency(e.target.value)}>
                  {currencyOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <p className="text-xs text-mute">{t('fhub.hub_currency_is_source')}</p>
              <button type="button" className="btn btn-accent" data-testid="fh-hub-alloc-save" disabled={!allocValid || busy}
                onClick={() => setDlg({ kind: 'allocate', fundingSourceId: allocSource, projectId: allocProject, allocatedAmount: Number(allocAmount), currency })}>{t('fhub.hub_allocate')}</button>
            </div>
            <div className="space-y-2 border-t border-line pt-3" data-testid="fh-hub-give-form">
              <h3 className="font-bold">{t('fhub.hub_give_title')}</h3>
              {!r.can_disburse && <p className="text-sm text-mute" data-testid="fh-hub-advisor-only">{t('fhub.hub_give_advisor_only')}</p>}
              <label className="block text-sm font-semibold">{t('fhub.hub_allocation')}
                <select className="input mt-1 font-normal" data-testid="fh-hub-exp-allocation" disabled={!r.can_disburse} value={expAllocation} onChange={(e) => setExpAllocation(e.target.value)}>
                  <option value="">{t('fhub.hub_select_allocation')}</option>
                  {activeAllocations.map((a) => (
                    <option key={a.id} value={a.id}>{projectLabel(a.project_id)} · {a.funding_source_name} · {t('fhub.hub_remaining')} {money(a.remaining, a.currency)}</option>
                  ))}
                </select>
              </label>
              {activeAllocations.length === 0 && <p className="text-xs text-mute" data-testid="fh-hub-no-allocations">{t('fhub.hub_no_allocations')}</p>}
              <label className="block text-sm font-semibold">{t('fhub.hub_amount_expense', { currency: expRow?.currency ?? currency })}
                <input type="number" min={0} step="any" className="input mt-1 font-normal" data-testid="fh-hub-exp-amount" disabled={!r.can_disburse} value={expAmount} onChange={(e) => setExpAmount(e.target.value)} />
              </label>
              {expRow && <p className="text-xs text-mute" data-testid="fh-hub-exp-remaining">{t('fhub.hub_remaining')}: {money(expRow.remaining, expRow.currency)}</p>}
              {overRemaining && <p role="alert" className="text-xs font-bold text-lateInk" data-testid="fh-hub-over-remaining">{t('fhub.hub_over_remaining')}</p>}
              <label className="block text-sm font-semibold">{t('fhub.hub_advance_ref')}
                <input className="input mt-1 font-normal" data-testid="fh-hub-exp-advance-ref" disabled={!r.can_disburse} value={expAdvanceRef} onChange={(e) => setExpAdvanceRef(e.target.value)} />
              </label>
              <label className="block text-sm font-semibold">{t('fhub.hub_invoice_ref')}
                <input className="input mt-1 font-normal" data-testid="fh-hub-exp-invoice-ref" disabled={!r.can_disburse} value={expInvoiceRef} onChange={(e) => setExpInvoiceRef(e.target.value)} />
              </label>
              {!refsValid && <p role="alert" className="text-xs font-bold text-lateInk" data-testid="fh-hub-ref-invalid">{t('fhub.hub_ref_invalid')}</p>}
              <button type="button" className="btn btn-accent" data-testid="fh-hub-exp-save" disabled={!expValid || busy}
                onClick={() => expRow && setDlg({ kind: 'give', allocationId: expRow.id, amount: Number(expAmount), currency: expRow.currency, advanceRef: advanceRef || null, invoiceRef: invoiceRef || null })}>{t('fhub.hub_give_expense')}</button>
            </div>
          </div>
        </>
      )}
      {dlg && (
        <FormDialog open onClose={() => setDlg(null)} testid="fh-hub-dialog"
          title={dlg.kind === 'allocate' ? t('fhub.hub_allocate_title') : dlg.kind === 'give' ? t('fhub.hub_give_title') : t('fhub.hub_allocations_title')}
          busy={busy} error={dlgError} onSubmit={(reason) => submitDlg(reason)} />
      )}
    </section>
  );
}

/**
 * The Finance hub landing page (owner decision D57, contract 0.15.361): read-only summary cards over the two separate registers Financial Advances and
 * Invoices, quick links into them, and their templates. A card a caller cannot see (no module) is left out; advance amounts appear only where the
 * register's own amounts rule shows them. The cards can be hidden and the thresholds set in Settings > Screens > Finance hub.
 */
export function FinanceHubPage() {
  const { t, i18n } = useTranslation();
  const cfg = useFinanceHubSettings();
  const w = cfg.widgets;
  const summary = useFinanceHubSummary(w.advances || w.invoices || !!w.cost);
  const outstanding = useFinanceHubOutstanding(w.outstanding);
  const s: FinanceHubSummary | undefined = summary.data;
  const adv = s?.advances ?? null;
  const inv = s?.invoices ?? null;
  const cst = s?.cost ?? null;
  const ctl = useFinanceControls(!!w.controls).data;
  const anyCard = w.advances || w.invoices || w.cost || w.controls || w.quick_links || w.templates || w.outstanding;
  const noAccess = s && s.advances == null && s.invoices == null && s.cost == null && outstanding.data?.rows == null;
  const hubDefs: HubWidgetDef[] = [
    { id: 'advances', enabled: Boolean(w.advances && adv), render: () => (
            <HubWidget ids={FINANCE_HUB_IDS} id="advances" icon="financeHub" title={t('fhub.adv_title')} link={{ to: '/registers/financial_advances?record_type=advance', label: t('fhub.open_register') }}>
              <Stat label={t('fhub.adv_open')} value={adv!.open_count} testid="fh-adv-open" />
              <Stat label={t('fhub.adv_overdue', { days: cfg.settle_warn_days })} value={adv!.overdue_count} testid="fh-adv-overdue" tone={adv!.overdue_count > 0 ? 'late' : undefined} />
              {adv!.open_amount != null
                ? <Stat label={t('fhub.adv_amount')} value={`${fmtAmount(adv!.open_amount, i18n.language)} ${adv!.currency ?? 'LYD'}`} testid="fh-adv-amount" />
                : <p className="text-xs text-mute" data-testid="fh-adv-amount-hidden">{t('fhub.amounts_hidden')}</p>}
            </HubWidget>
    ) },
    { id: 'invoices', enabled: Boolean(w.invoices && inv), render: () => (
            <HubWidget ids={FINANCE_HUB_IDS} id="invoices" icon="financeHub" title={t('fhub.inv_title')} link={{ to: '/registers/invoices', label: t('fhub.open_register') }}>
              <Stat label={t('fhub.inv_open')} value={inv!.open_count} testid="fh-inv-open" />
              <Stat label={t('fhub.inv_overdue')} value={inv!.overdue_count} testid="fh-inv-overdue" tone={inv!.overdue_count > 0 ? 'late' : undefined} />
              <div className="mt-1 border-t border-line pt-2">
                <p className="mb-1 text-xs font-semibold text-mute">{t('fhub.inv_by_state')}</p>
                {(['Received', 'UnderReview', 'Approved', 'Disputed'] as const).map((st) => (
                  <Stat key={st} label={t(`fhub.inv_state_${st}`)} value={inv!.by_state?.[st] ?? 0} testid={`fh-inv-state-${st}`} />
                ))}
                <p className="mb-1 mt-2 text-xs font-semibold text-mute">{t('fhub.inv_aging')}</p>
                {inv!.aging.map((bk, i, all) => {
                  const prev = i === 0 ? 0 : (all[i - 1]!.upto ?? 0);
                  const label = i === 0 ? t('fhub.inv_age_first', { days: bk.upto }) : bk.upto == null ? t('fhub.inv_age_third', { days: prev }) : t('fhub.inv_age_second', { from: prev + 1, to: bk.upto });
                  return <Stat key={i} label={label} value={bk.count} testid={`fh-inv-age-${i}`} />;
                })}
              </div>
            </HubWidget>
    ) },
    { id: 'cost', enabled: Boolean(w.cost && cst), render: () => (
            <HubWidget ids={FINANCE_HUB_IDS} id="cost" icon="financeHub" title={t('fhub.cost_title')} link={{ to: '/registers/contract_boq', label: t('fhub.open_register') }}>
            <p className="text-xs text-mute">{t('fhub.cost_note')}</p>
            {cst!.packages.length === 0 && <p className="text-sm text-mute" data-testid="fh-cost-none">{t('fhub.cost_none')}</p>}
            {cst!.packages.length > 0 && (
              <div className="overflow-x-auto">
                <div role="table" className="w-full text-sm" data-testid="fh-cost-table">
                  <div role="rowgroup"><div role="row" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }} className="text-start text-xs text-mute">
                    <div role="columnheader" className="py-1 text-start">{t('fhub.cost_package')}</div><div role="columnheader" className="text-end">{t('fhub.cost_budget')}</div><div role="columnheader" className="text-end">{t('fhub.cost_baseline')}</div>
                    <div role="columnheader" className="text-end">{t('fhub.cost_committed')}</div><div role="columnheader" className="text-end">{t('fhub.cost_invoiced')}</div><div role="columnheader" className="text-end">{t('fhub.cost_forecast')}</div>
                  </div></div>
                  <div role="rowgroup">
                    {cst!.packages.map((x) => {
                      const over = x.budget != null && x.forecast > x.budget;
                      return (
                        <div role="row" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }} key={x.package} data-testid={`fh-cost-${x.package || 'none'}`} className="border-t border-line">
                          <div role="cell" className="py-1">{x.package || '—'}</div>
                          <div role="cell" className="text-end">{x.budget != null ? fmtAmount(x.budget, i18n.language) : '—'}</div>
                          <div role="cell" className="text-end">{fmtAmount(x.baseline, i18n.language)}</div>
                          <div role="cell" className="text-end">{fmtAmount(x.committed, i18n.language)}</div>
                          <div role="cell" className="text-end">{fmtAmount(x.invoiced, i18n.language)}</div>
                          <div role="cell" className={`text-end font-semibold ${over ? 'text-lateInk' : ''}`} title={over ? t('fhub.cost_over') : undefined}>{fmtAmount(x.forecast, i18n.language)}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
            {cst!.unassigned_invoiced > 0 && <Stat label={t('fhub.cost_unassigned')} value={fmtAmount(cst!.unassigned_invoiced, i18n.language)} testid="fh-cost-unassigned" />}
            {cst!.lines_without_price > 0 && <p className="text-xs text-mute" data-testid="fh-cost-no-price">{t('fhub.cost_no_price', { count: cst!.lines_without_price })}</p>}
            {cst!.invoiced_by_region.length > 0 && (
              <div className="mt-1 border-t border-line pt-2">
                <p className="mb-1 text-xs font-semibold text-mute">{t('fhub.cost_regions')}</p>
                {cst!.invoiced_by_region.map((g) => (
                  <Stat key={g.region_id ?? 'global'} label={(i18n.language === 'ar' && g.name_ar) || g.name_en || '—'} value={fmtAmount(g.invoiced, i18n.language)} testid={`fh-cost-region-${g.region_id ?? 'global'}`} />
                ))}
              </div>
            )}
            </HubWidget>
    ) },
    { id: 'controls', enabled: Boolean(w.controls && ctl && (ctl.match != null || ctl.duplicates != null || ctl.custody != null)), render: () => (
            <HubWidget ids={FINANCE_HUB_IDS} id="controls" icon="financeHub" title={t('fhub.ctl_title')}>
              <p className="text-xs text-mute">{t('fhub.ctl_note', { pct: ctl!.tolerance_pct, days: ctl!.grace_days })}</p>
              {ctl!.match != null && (
                <div data-testid="fh-ctl-match">
                  <Stat label={t('fhub.ctl_match')} value={`${ctl!.match.flagged}/${ctl!.match.orders_checked}`} testid="fh-ctl-match-count" tone={ctl!.match.flagged > 0 ? 'late' : undefined} />
                  <ul className="text-xs">{ctl!.match.rows.map((r) => (
                    <li key={r.order_id} className="flex flex-wrap justify-between gap-2 border-t border-line py-1" data-testid="fh-ctl-match-row">
                      <span className="mono">{r.po_wo_no ?? r.order_id.slice(0, 8)}</span>
                      <span>{r.flags.map((x) => t(`fhub.ctl_flag_${x}`)).join(', ')}</span>
                      <span className="mono">{fmtAmount(r.invoiced ?? 0, i18n.language)} / {fmtAmount(r.ordered_value, i18n.language)}</span>
                    </li>))}</ul>
                  {ctl!.match.truncated && <p className="text-xs text-mute">{t('fhub.ctl_truncated')}</p>}
                </div>)}
              {ctl!.duplicates != null && (
                <div className="mt-1 border-t border-line pt-2" data-testid="fh-ctl-dup">
                  <Stat label={t('fhub.ctl_dup')} value={ctl!.duplicates.groups} testid="fh-ctl-dup-count" tone={ctl!.duplicates.groups > 0 ? 'late' : undefined} />
                  <ul className="text-xs">{ctl!.duplicates.rows.map((r) => (
                    <li key={`${r.supplier}|${r.invoice_no}`} className="flex justify-between gap-2 py-0.5" data-testid="fh-ctl-dup-row"><span>{r.supplier ?? '-'}</span><span className="mono">{r.invoice_no} x{r.count}</span></li>))}</ul>
                </div>)}
              {ctl!.custody != null && (
                <div className="mt-1 border-t border-line pt-2" data-testid="fh-ctl-custody">
                  <Stat label={t('fhub.ctl_custody')} value={ctl!.custody.people} testid="fh-ctl-custody-count" />
                  <ul className="text-xs">{ctl!.custody.rows.map((r) => (
                    <li key={r.custodian_user_id} className="flex flex-wrap justify-between gap-2 py-0.5" data-testid="fh-ctl-custody-row">
                      <span>{r.name ?? r.custodian_user_id.slice(0, 8)}</span>
                      <span>{t('fhub.ctl_custody_line', { open: r.open_advances, overdue: r.overdue_advances })}</span>
                      <span className="mono">{r.open_balance != null ? fmtAmount(r.open_balance, i18n.language) : t('fhub.ctl_hidden')}</span>
                    </li>))}</ul>
                </div>)}
            </HubWidget>
    ) },
    { id: 'budget', enabled: Boolean(w.invoices && inv), render: () => <BudgetCard /> },
    { id: 'outstanding', enabled: Boolean(w.outstanding && outstanding.data?.rows), render: () => {
      const rows = outstanding.data?.rows ?? [];
      return (
            <HubWidget ids={FINANCE_HUB_IDS} id="outstanding" icon="financeHub" title={t('fhub.out_title')} link={{ to: '/registers/financial_advances?record_type=advance', label: t('fhub.open_register') }}>
              {rows.length === 0 && <p className="text-sm text-mute" data-testid="fh-out-empty">{t('fhub.out_empty')}</p>}
              {rows.map((r, i) => (
                <div key={r.custodian_user_id ?? `none-${r.site_id ?? i}`} className="flex items-baseline justify-between gap-2 border-t border-line pt-1 first:border-t-0 first:pt-0" data-testid={`fh-out-row-${i}`}>
                  <span className="min-w-0 flex-1 truncate text-sm text-mute">
                    {r.custodian_name ?? t('fhub.out_no_custodian')}
                    {r.site_code && <span className="text-xs"> · {r.site_code}{i18n.language === 'ar' && r.site_name_ar ? ` ${r.site_name_ar}` : r.site_name ? ` ${r.site_name}` : ''}</span>}
                  </span>
                  <span className="shrink-0 text-sm font-bold" data-testid={`fh-out-amt-${i}`}>
                    {r.open_amount != null ? `${fmtAmount(r.open_amount, i18n.language)} ${outstanding.data?.currency ?? 'LYD'}` : t('fhub.amounts_hidden')}
                  </span>
                  <span className="shrink-0 text-xs text-mute" data-testid={`fh-out-cnt-${i}`}>{t('fhub.out_count', { count: r.open_count })}</span>
                </div>
              ))}
            </HubWidget>
      );
    } },
    { id: 'links', enabled: Boolean(w.quick_links && (s?.advances != null || s?.invoices != null)), render: () => (
            <HubWidget ids={FINANCE_HUB_IDS} id="links" icon="link" title={t('fhub.links_title')}>
              <nav className="flex flex-col gap-1" aria-label={t('fhub.links_title')}>
                {s?.advances != null && (
                  <>
                    <Link className="text-sm text-link" data-testid="fh-link-adv" to="/registers/financial_advances">{t('fhub.link_adv_all')}</Link>
                    <Link className="text-sm text-link" data-testid="fh-link-adv-open" to="/registers/financial_advances?record_type=advance">{t('fhub.link_adv_open')}</Link>
                    <Link className="text-sm text-link" data-testid="fh-link-adv-expenses" to="/registers/financial_advances?record_type=expense">{t('fhub.link_adv_expenses')}</Link>
                    <Link className="text-sm text-link" data-testid="fh-link-adv-settlements" to="/registers/financial_advances?record_type=settlement">{t('fhub.link_adv_settlements')}</Link>
                    <Link className="text-sm text-link" data-testid="fh-link-adv-triage" to="/registers/financial_advances?triage=pending">{t('fhub.link_adv_triage')}</Link>
                  </>
                )}
                {s?.invoices != null && (
                  <>
                    <Link className="text-sm text-link" data-testid="fh-link-inv" to="/registers/invoices">{t('fhub.link_inv_all')}</Link>
                    <Link className="text-sm text-link" data-testid="fh-link-inv-triage" to="/registers/invoices?triage=pending">{t('fhub.link_inv_triage')}</Link>
                  </>
                )}
              </nav>
            </HubWidget>
    ) },
    { id: 'templates', enabled: Boolean(w.templates && (s?.advances != null || s?.invoices != null)), render: () => (
            <HubWidget ids={FINANCE_HUB_IDS} id="templates" icon="template" title={t('fhub.templates_title')} link={{ to: '/data-hub/templates', label: t('fhub.open_templates') }}>
              <p className="text-sm text-mute">{t('fhub.templates_note')}</p>
              <ul className="list-disc ps-5 text-sm">
                {s?.advances != null && <li data-testid="fh-tpl-adv">{t('fhub.tpl_adv')}</li>}
                {s?.invoices != null && <li data-testid="fh-tpl-inv">{t('fhub.tpl_inv')}</li>}
              </ul>
            </HubWidget>
    ) },
  ];
  return (
    <div className="space-y-4" data-testid="page-finance-hub">
      <PageHeader title={t('fhub.title')} subtitle={t('fhub.subtitle')} settings="finance_hub" />
      <CentralHubSection />
      {!anyCard && <EmptyState title={t('fhub.all_hidden')} />}
      {anyCard && summary.isError && <p role="alert" className="card p-4 text-lateInk" data-testid="fh-error">{errText(summary.error, t)}</p>}
      {anyCard && !summary.isError && !s && (w.advances || w.invoices || w.cost) && <LoadingSkeleton rows={3} />}
      <HubGrid defs={hubDefs} className="grid gap-3 md:grid-cols-2" />

      {noAccess && <EmptyState title={t('fhub.no_access')} />}
    </div>
  );
}
