import { useTranslation } from 'react-i18next';
import { useMatDeliverySite } from '@/api/matRecon';
import { fmtDate } from '@/lib/time';

const num = (n: number | null): string => (n === null ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: 3 }));

/**
 * G-12: the delivery confirmation of the record's site computed from the posted DN movements, inside the Material
 * Reconciliation form. Delivered per item, the DN documents and the latest delivery date come from the movements; the
 * supply column is the receipts figure of the reconciliation (3300). Nothing here is typed: the typed confirmation
 * (received, shortage, damage, carrier, proof) stays on the record fields, and a typed value over the computed figure is
 * kept with a reason in the audit log (the override door of 3300). Mobile: the table scrolls sideways.
 */
export function MatDeliveryPanel({ siteId }: { siteId: string | undefined }) {
  const { t, i18n } = useTranslation();
  const q = useMatDeliverySite(siteId);
  const d = q.data;
  if (!d || !d.computed || d.items.length === 0) return null;
  return (
    <section className="card mt-4 space-y-3 p-4" data-testid="mat-delivery">
      <div><h3 className="font-bold">{t('matDelivery.title')}</h3><p className="text-sm text-mute">{t('matDelivery.note')}</p></div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-start text-mute">
            <th className="text-start">{t('matRecon.item')}</th>
            <th className="text-end">{t('matDelivery.delivered')}</th>
            <th className="text-end">{t('matDelivery.dn_count')}</th>
            <th className="text-end">{t('matDelivery.dn_last')}</th>
            <th>{t('matDelivery.dn_refs')}</th>
            <th className="text-end">{t('matRecon.supplied')}</th>
          </tr></thead>
          <tbody>
            {d.items.map((r) => (
              <tr key={r.item_id} data-testid={`mat-delivery-row-${r.code}`}>
                <td>{r.code} <span className="text-mute">{r.name_en}</span></td>
                <td className="text-end font-semibold" data-testid={`mat-delivery-qty-${r.code}`}>{num(r.delivered)}</td>
                <td className="text-end">{r.dn_count}</td>
                <td className="text-end">{r.dn_last ? fmtDate(r.dn_last, i18n.language) : '—'}</td>
                <td>{r.dn_refs.length > 0 ? r.dn_refs.join(', ') : '—'}</td>
                <td className="text-end">{num(r.supplied)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
