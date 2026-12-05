import { useTranslation } from 'react-i18next';
import { useInvoiceMatch, type InvoiceMatch } from '@/api/financeHub';

const num = (n: number | null): string => (n === null ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: 2 }));
const TONE: Record<InvoiceMatch['state'], string> = {
  matched: 'bg-doneBg text-doneInk', over_billed: 'bg-lateBg text-lateInk', under_billed: 'bg-waitBg text-waitInk', no_order: 'bg-lockBg text-lockInk',
  no_baseline: 'bg-lockBg text-lockInk', received_not_visible: 'bg-lockBg text-lockInk', not_visible: 'bg-lockBg text-lockInk',
};

/**
 * I1: the invoice-receipt match inside the invoice form, for the approver. Derived on read: the order value, what was received, what was invoiced before and
 * this invoice, and the verdict. It only shows (warn mode); refusing to pay stays the finance-hub switch. Mobile: the figures stack in two columns.
 */
export function InvoiceMatchPanel({ entityId }: { entityId: string | undefined }) {
  const { t } = useTranslation();
  const q = useInvoiceMatch(entityId);
  const m = q.data;
  if (!m || m.state === 'not_visible') return null;
  const rows: [string, number | null][] = [['ordered', m.ordered_value], ['received', m.received_value], ['before', m.invoiced_before], ['this', m.this_invoice]];
  return (
    <section className="card mt-4 space-y-3 p-4" data-testid="invoice-match">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold">{t('invoiceMatch.title')}</h3>
        <span className={`chip ${TONE[m.state]}`} data-testid="invoice-match-state">{t(`invoiceMatch.state_${m.state}`)}</span>
      </div>
      {m.po_wo_no && <p className="text-sm text-mute">{t('invoiceMatch.order', { no: m.po_wo_no })}</p>}
      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        {rows.map(([k, v]) => <div key={k}><dt className="text-mute">{t(`invoiceMatch.${k}`)}</dt><dd className="font-semibold" data-testid={`invoice-match-${k}`}>{num(v)}</dd></div>)}
      </dl>
      {m.state === 'over_billed' && <p className="text-sm text-lateInk" role="alert" data-testid="invoice-match-over">{t('invoiceMatch.over_by', { n: num(m.over_billed_by), pct: m.tolerance_pct })}</p>}
    </section>
  );
}
