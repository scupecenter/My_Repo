import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { FINANCE_HUB_SEED, useFinanceBudget, useFinanceControls, useFinanceHubOutstanding, useFinanceHubSettings, useFinanceHubSummary, useFinanceOrders, type FinanceHubSummary } from '@/api/financeHub';
import { IndexReading } from './dashboardIndexReading';
import { useFinanceBudget, useFinanceControls, useFinanceHubOutstanding, useFinanceHubSettings, useFinanceHubSummary, type FinanceHubSummary } from '@/api/financeHub';
import { PageHeader } from '@/components/PageHeader';
import { errText } from '@/components/FormDialog';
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
          <thead><tr className="text-start text-xs text-mute">
            <th className="p-1 text-start">{t('fhub.budget_for')}</th><th className="p-1 text-end">{t('fhub.budget_planned')}</th><th className="p-1 text-end">{t('fhub.budget_actual')}</th>
            <th className="p-1 text-end">{t('fhub.budget_paid')}</th><th className="p-1 text-end">{t('fhub.budget_variance')}</th><th className="p-1 text-end">{t('fhub.budget_used')}</th>
            <th className="p-1 text-end" title={t('fhub.ev_hint')}>{t('fhub.ev_progress')}</th><th className="p-1 text-end" title={t('fhub.ev_hint')}>{t('fhub.ev_ev')}</th>
            <th className="p-1 text-end" title={t('fhub.cpi_hint')}>{t('fhub.ev_cpi')}</th><th className="p-1 text-end" title={t('fhub.eac_hint')}>{t('fhub.ev_eac')}</th>
          </tr></thead>
          <tbody>
            {r.lines.map((l) => (
              <tr key={`${l.scope}:${l.ref}`} className="border-t border-line" data-testid={`fh-budget-row-${l.scope}-${l.ref}`}>
                <td className="p-1"><span className="chip me-1">{t(`fhub.budget_scope_${l.scope}`)}</span>{l.label}{l.category && <span className="chip ms-1" title={t('fbudget.category')} data-testid={`fh-budget-category-${l.scope}-${l.ref}`}>{l.category}</span>}{l.contract_value != null && <span className="ms-2 text-xs text-mute" data-testid={`fh-budget-contract-${l.ref}`}>{t('fhub.contract_value', { value: fmtAmount(l.contract_value, i18n.language) })}</span>}{l.contract_other_currency > 0 && <span className="ms-2 text-xs text-mute">{t('fhub.contract_other_cur', { n: l.contract_other_currency })}</span>}</td>
                <td className="p-1 text-end tnum">{fmtAmount(l.planned, i18n.language)}{l.committed != null && <div className="text-xs text-mute" title={t('fhub.committed_hint')} data-testid={`fh-budget-committed-${l.scope}-${l.ref}`}>{t('fhub.committed', { value: fmtAmount(l.committed, i18n.language) })}</div>}{l.committed_other_currency > 0 && <div className="text-xs text-mute">{t('fhub.committed_other_cur', { n: l.committed_other_currency })}</div>}{l.labor_cost != null && l.labor_hours != null && l.labor_hours > 0 && <div className="text-xs text-mute" title={t('fhub.labor_hint')} data-testid={`fh-budget-labor-${l.scope}-${l.ref}`}>{t('fhub.labor', { value: fmtAmount(l.labor_cost, i18n.language), hours: l.labor_hours })}{(l.labor_unpriced_hours ?? 0) > 0 && ` ${t('fhub.labor_unpriced', { hours: l.labor_unpriced_hours })}`}</div>}</td>
                <td className="p-1 text-end tnum" title={t('fhub.budget_actual_split', { invoiced: fmtAmount(l.invoiced, i18n.language), advances: fmtAmount(l.advances, i18n.language) })} data-testid={`fh-budget-actual-${l.scope}-${l.ref}`}>{fmtAmount(l.actual, i18n.language)}</td>
                <td className="p-1 text-end tnum">{fmtAmount(l.paid, i18n.language)}</td>
                <td className={`p-1 text-end tnum ${l.over ? 'font-bold text-lateInk' : ''}`} data-testid={`fh-budget-var-${l.scope}-${l.ref}`}>{fmtAmount(l.variance, i18n.language)}</td>
                <td className={`p-1 text-end tnum ${l.over ? 'font-bold text-lateInk' : ''}`}>{l.used_pct == null ? '—' : `${l.used_pct}%`}</td>
                <td className="p-1 text-end tnum">{l.progress_pct == null ? '—' : `${l.progress_pct}%`}</td>
                <td className="p-1 text-end tnum">{l.ev == null ? '—' : fmtAmount(l.ev, i18n.language)}</td>
                <td className={`p-1 text-end tnum ${l.cpi != null && l.cpi < 1 ? 'font-bold text-lateInk' : ''}`} data-testid={`fh-budget-cpi-${l.scope}-${l.ref}`}><IndexReading kind="cpi" value={l.cpi} compact testid={`fh-budget-cpi-reading-${l.scope}-${l.ref}`} /></td>
                <td className={`p-1 text-end tnum ${l.cpi != null && l.cpi < 1 ? 'font-bold text-lateInk' : ''}`} data-testid={`fh-budget-cpi-${l.scope}-${l.ref}`}>{l.cpi == null ? '—' : l.cpi.toFixed(2)}</td>
                <td className={`p-1 text-end tnum ${l.eac != null && l.eac > l.planned ? 'font-bold text-lateInk' : ''}`} data-testid={`fh-budget-eac-${l.scope}-${l.ref}`}>{l.eac == null ? '—' : fmtAmount(l.eac, i18n.language)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.by_category.some((c) => c.category !== '') && (
        <div className="overflow-x-auto" data-testid="fh-by-category">
          <h3 className="mt-2 text-sm font-bold" title={t('fhub.cat_hint')}>{t('fhub.cat_title')}</h3>
          <table className="w-full text-sm">
            <thead><tr className="text-xs text-mute"><th className="p-1 text-start">{t('fbudget.category')}</th><th className="p-1 text-end">{t('fhub.budget_planned')}</th><th className="p-1 text-end">{t('fhub.budget_actual')}</th><th className="p-1 text-end">{t('fhub.budget_paid')}</th></tr></thead>
            <tbody>
              {r.by_category.map((c) => (
                <tr key={c.category} className="border-t border-line" data-testid={`fh-cat-row-${c.category || 'none'}`}>
                  <td className="p-1">{c.category || t('fbudget.no_category')}</td>
                  <td className="p-1 text-end tnum">{fmtAmount(c.planned, i18n.language)}</td>
                  <td className="p-1 text-end tnum">{fmtAmount(c.actual, i18n.language)}</td>
                  <td className="p-1 text-end tnum">{fmtAmount(c.paid, i18n.language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.equipment.length > 0 && (
        <div className="overflow-x-auto" data-testid="fh-equipment">
          <h3 className="mt-2 text-sm font-bold" title={t('fhub.equip_hint')}>{t('fhub.equip_title')}</h3>
          <table className="w-full text-sm" data-testid="fh-equipment-table">
            <thead><tr className="text-xs text-mute"><th className="p-1 text-start">{t('fhub.equip_item')}</th><th className="p-1 text-end">{t('fhub.equip_purchase')}</th><th className="p-1 text-end">{t('fhub.equip_invoiced')}</th><th className="p-1 text-end">{t('fhub.equip_total')}</th></tr></thead>
            <tbody>
              {r.equipment.map((e) => (
                <tr key={e.entity_id} className="border-t border-line" data-testid={`fh-equipment-row-${e.entity_id}`}>
                  <td className="p-1"><Link className="underline" to={`/registers/tools_equipment?record=${e.entity_id}`}>{e.equipment_no} {e.name}</Link></td>
                  <td className="p-1 text-end tnum">{e.purchase_cost != null ? fmtAmount(e.purchase_cost, i18n.language) : '—'}{e.purchase_other_currency && <span className="ms-1 text-xs text-mute">{t('fhub.equip_other_cur')}</span>}</td>
                  <td className="p-1 text-end tnum">{fmtAmount(e.invoiced, i18n.language)}</td>
                  <td className="p-1 text-end tnum font-semibold">{fmtAmount(e.total, i18n.language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-mute" data-testid="fh-budget-cpi-explain">{t('dash.index.cpi.explain')}</p>
      <p className="text-xs text-mute">{t('fhub.budget_note', { currency: cur })}</p>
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
  const summary = useFinanceHubSummary(w.advances || w.invoices || w.cost);
  const outstanding = useFinanceHubOutstanding(w.outstanding);
  const s: FinanceHubSummary | undefined = summary.data;
  const adv = s?.advances ?? null;
  const inv = s?.invoices ?? null;
  const ctl = useFinanceControls(!!w.controls).data;
  const ord = useFinanceOrders(!!w.controls).data;
  const anyCard = w.advances || w.invoices || w.controls || w.cost || w.quick_links || w.templates || w.outstanding;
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
            {ord != null && (
              <div className="mt-1 border-t border-line pt-2" data-testid="fh-ord">
                <p className="text-xs text-mute">{t('fhub.ord_note')}</p>
                <Stat label={t('fhub.ord_flagged')} value={`${ord.flagged}/${ord.orders}`} testid="fh-ord-count" tone={ord.flagged > 0 ? 'late' : undefined} />
                {ord.rows.length === 0 && <p className="text-sm text-mute">{t('fhub.ord_none')}</p>}
                {ord.rows.length > 0 && (
                  <div className="overflow-x-auto" role="group" aria-label={t('fhub.ord_title')} tabIndex={0}>
                    <table className="w-full text-xs" data-testid="fh-ord-table">
                      <thead><tr className="text-start text-mute">
                        <th className="py-1 text-start">{t('fhub.ord_order')}</th><th className="text-end">{t('fhub.ord_budget')}</th><th className="text-end">{t('fhub.ord_committed')}</th>
                        <th className="text-end">{t('fhub.ord_invoiced')}</th><th className="text-end">{t('fhub.ord_advances')}</th><th className="text-end">{t('fhub.ord_remaining')}</th><th className="text-end">{t('fhub.ord_new')}</th>
                      </tr></thead>
                      <tbody>
                        {ord.rows.map((r) => {
                          const fmt = (n: number | null) => (n == null ? '—' : fmtAmount(n, i18n.language));
                          const flagText = r.flags.map((x) => t(`fhub.ord_flag_${x}`)).join(', ');
                          return (
                            <tr key={r.order_id} className="border-t border-line" data-testid="fh-ord-row" title={flagText || undefined}>
                              <td className="mono py-1">{r.po_wo_no ?? r.order_id.slice(0, 8)}</td>
                              <td className="text-end">{fmt(r.budget)}</td><td className="text-end">{fmt(r.committed)}</td>
                              <td className="text-end">{fmt(r.invoiced)}</td><td className="text-end">{fmt(r.advances)}</td>
                              <td className={`text-end font-semibold ${r.remaining != null && r.remaining < 0 ? 'text-lateInk' : ''}`}>{fmt(r.remaining)}</td>
                              <td className="space-x-2 text-end rtl:space-x-reverse">
                                {[['invoices', 'ord_new_invoice'], ['financial_advances', 'ord_new_advance']].map(([reg, label]) => (
                                  <Link key={reg} className="text-link" data-testid={`fh-ord-new-${reg}`} to={`/registers/${reg}?record=new&from=order&order=${r.order_id}${r.remaining != null && r.remaining > 0 ? `&amount=${r.remaining}` : ''}`}>{t(`fhub.${label}`)}</Link>
                                ))}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {ord.truncated && <p className="text-xs text-mute">{t('fhub.ctl_truncated')}</p>}
              </div>)}
            </HubWidget>
    ) },
    { id: 'cost', enabled: Boolean(w.cost && s?.cost), render: () => {
      const c = s?.cost;
      if (!c) return null;
      return (
            <HubWidget ids={FINANCE_HUB_IDS} id="cost" icon="financeHub" title={t('fhub.cost_title')} link={{ to: '/registers/contract_boq', label: t('fhub.open_register') }}>
<p className="text-xs text-mute">{t('fhub.cost_note')}</p>
            {c.packages.length === 0 && <p className="text-sm text-mute" data-testid="fh-cost-none">{t('fhub.cost_none')}</p>}
            {c.packages.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="fh-cost-table">
                  <thead><tr className="text-start text-xs text-mute">
                    <th className="py-1 text-start">{t('fhub.cost_package')}</th><th className="text-end">{t('fhub.cost_budget')}</th><th className="text-end">{t('fhub.cost_baseline')}</th>
                    <th className="text-end">{t('fhub.cost_committed')}</th><th className="text-end">{t('fhub.cost_invoiced')}</th><th className="text-end">{t('fhub.cost_forecast')}</th>
                  </tr></thead>
                  <tbody>
                    {c.packages.map((x) => {
                      const over = x.budget != null && x.forecast > x.budget;
                      return (
                        <tr key={x.package} data-testid={`fh-cost-${x.package || 'none'}`} className="border-t border-line">
                          <td className="py-1">{x.package || '—'}</td>
                          <td className="text-end">{x.budget != null ? fmtAmount(x.budget, i18n.language) : '—'}</td>
                          <td className="text-end">{fmtAmount(x.baseline, i18n.language)}</td>
                          <td className="text-end">{fmtAmount(x.committed, i18n.language)}</td>
                          <td className="text-end">{fmtAmount(x.invoiced, i18n.language)}</td>
                          <td className={`text-end font-semibold ${over ? 'text-lateInk' : ''}`} title={over ? t('fhub.cost_over') : undefined}>{fmtAmount(x.forecast, i18n.language)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {c.unassigned_invoiced > 0 && <Stat label={t('fhub.cost_unassigned')} value={fmtAmount(c.unassigned_invoiced, i18n.language)} testid="fh-cost-unassigned" />}
            {c.lines_without_price > 0 && <p className="text-xs text-mute" data-testid="fh-cost-no-price">{t('fhub.cost_no_price', { count: c.lines_without_price })}</p>}
            {c.invoiced_by_region.length > 0 && (
              <div className="mt-1 border-t border-line pt-2">
                <p className="mb-1 text-xs font-semibold text-mute">{t('fhub.cost_regions')}</p>
                {c.invoiced_by_region.map((g) => (
                  <Stat key={g.region_id ?? 'global'} label={(i18n.language === 'ar' && g.name_ar) || g.name_en || '—'} value={fmtAmount(g.invoiced, i18n.language)} testid={`fh-cost-region-${g.region_id ?? 'global'}`} />
                ))}
              </div>
            )}
            </HubWidget>
    ) } },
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
            <HubWidget ids={FINANCE_HUB_IDS} id="templates" icon="template" title={t('fhub.templates_title')} link={{ to: '/templates', label: t('fhub.open_templates') }}>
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
      {!anyCard && <EmptyState title={t('fhub.all_hidden')} />}
      {anyCard && summary.isError && <p role="alert" className="card p-4 text-lateInk" data-testid="fh-error">{errText(summary.error, t)}</p>}
      {anyCard && !summary.isError && !s && (w.advances || w.invoices || w.cost) && <LoadingSkeleton rows={3} />}
      <HubGrid defs={hubDefs} className="grid gap-3 md:grid-cols-2" />

      {noAccess && <EmptyState title={t('fhub.no_access')} />}
    </div>
  );
}
