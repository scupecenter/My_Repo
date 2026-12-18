import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react';
import { useOrderLineStatus, usePoReceiptCheckSwitch } from '@/api/poReceipt';
import { QueryFallback } from '@/components/States';
import { Table } from '@/components/ui/Table';

/**
 * WH-2 (migration 1484, contract 0.15.1484): the receipt side of the receipt-vs-order check. Shown in the Warehouse document form while the
 * document is a receipt (record type pl) that names a Procurement order: what was ordered, received, is pending and is still open per line, with
 * the unit and name as the prefill reference. A fully received (or over-received) order shows a warning; the warning never blocks the document
 * (the receipt and its approval chain are unchanged).
 */
export function ReceiptCheckPanel({ orderId }: { orderId: string }) {
  const { t } = useTranslation();
  const sw = usePoReceiptCheckSwitch();
  const q = useOrderLineStatus(orderId, Boolean(sw.data?.enabled));
  if (!sw.data?.enabled) return null;
  if (!q.data) {
    // A 404 means the order is outside the caller's reach: say so plainly rather than pretend there is no order.
    if (q.isError) return <p role="alert" className="rounded-md bg-waitBg p-3 text-sm text-waitInk" data-testid="receipt-check-missing">{t('poRcpt.order_not_found')}</p>;
    return <QueryFallback queries={[q]} testid="receipt-check-loading" />;
  }
  const st = q.data;
  const full = st.lines.length > 0 && st.lines.every((l) => l.open <= 0);
  return (
    <section className="card space-y-2 p-4" data-testid="receipt-check-panel" aria-label={t('poRcpt.check_title')}>
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-bold">{t('poRcpt.check_title')}</h2>
        <span className="chip" data-testid="receipt-check-status">{t(`poLines.status_${st.status}`)}</span>
      </div>
      {st.lines.length === 0 && <p className="text-sm text-mute" data-testid="receipt-check-empty">{t('poRcpt.no_lines')}</p>}
      {st.lines.length > 0 && (
        <Table className="w-full text-sm" data-testid="receipt-check-table">
          <thead><tr className="text-start text-xs text-mute">
            <th className="p-1 text-start">{t('poLines.item')}</th>
            <th className="p-1 text-start">{t('poLines.name')}</th>
            <th className="p-1 text-start">{t('poLines.unit')}</th>
            <th className="p-1 text-end">{t('poLines.ordered')}</th>
            <th className="p-1 text-end">{t('poLines.received')}</th>
            <th className="p-1 text-end">{t('poLines.pending')}</th>
            <th className="p-1 text-end">{t('poLines.open')}</th>
          </tr></thead>
          <tbody>
            {st.lines.map((l) => (
              <tr key={l.item_code} className="border-t border-line" data-testid={`receipt-check-line-${l.item_code}`} data-open={l.open}>
                <td className="p-1 mono">{l.item_code}</td>
                <td className="p-1">{l.name ?? '—'}</td>
                <td className="p-1">{l.unit ?? '—'}</td>
                <td className="p-1 text-end tnum">{l.ordered}</td>
                <td className="p-1 text-end tnum">{l.received}</td>
                <td className="p-1 text-end tnum">{l.pending}</td>
                <td className={`p-1 text-end tnum ${l.open < 0 ? 'font-bold text-lateInk' : ''}`} data-testid={`receipt-check-open-${l.item_code}`}>{l.open}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {full && (
        <p role="alert" className="flex items-center gap-2 rounded-md bg-lateBg p-3 text-sm text-lateInk" data-testid="receipt-check-warn">
          <TriangleAlert size={16} aria-hidden />{t('poRcpt.over_warn')}
        </p>
      )}
    </section>
  );
}
