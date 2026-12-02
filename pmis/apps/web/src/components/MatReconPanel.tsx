import { useTranslation } from 'react-i18next';
import { useMatReconSite } from '@/api/matRecon';

const num = (n: number | null): string => (n === null ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: 3 }));

/**
 * B2: the computed reconciliation of the record's site, inside the Material Reconciliation form. Supplied, issued, returned, installed and remaining come from posted
 * movements and the As-Built record; nothing here is typed. The typed physical count and the variance reason stay on the record fields. Mobile: the table scrolls sideways.
 */
export function MatReconPanel({ siteId }: { siteId: string | undefined }) {
  const { t } = useTranslation();
  const q = useMatReconSite(siteId);
  const d = q.data;
  if (!d || !d.computed || d.items.length === 0) return null;
  const cols = ['supplied', 'issued', 'returned', 'installed', 'remaining', 'contract'] as const;
  return (
    <section className="card mt-4 space-y-3 p-4" data-testid="mat-recon">
      <div><h3 className="font-bold">{t('matRecon.title')}</h3><p className="text-sm text-mute">{t('matRecon.note')}</p></div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-start text-mute"><th className="text-start">{t('matRecon.item')}</th>{cols.map((c) => <th key={c} className="text-end">{t(`matRecon.${c}`)}</th>)}</tr></thead>
          <tbody>
            {d.items.map((r) => (
              <tr key={r.item_id} data-testid={`mat-recon-row-${r.code}`}>
                <td>{r.code} <span className="text-mute">{r.name_en}</span></td>
                <td className="text-end">{num(r.supplied)}</td><td className="text-end">{num(r.issued)}</td><td className="text-end">{num(r.returned)}</td><td className="text-end">{num(r.installed)}</td>
                <td className={`text-end font-semibold ${r.remaining < 0 ? 'text-lateInk' : ''}`} data-testid={`mat-recon-remaining-${r.code}`}>{num(r.remaining)}</td>
                <td className="text-end">{num(r.contract_qty)}{r.contract_scope === 'site' && <span className="chip ms-1">{t('matRecon.site_level')}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
