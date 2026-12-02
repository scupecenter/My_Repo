import { useTranslation } from 'react-i18next';
import { useMatReconSite } from '@/api/matRecon';
import type { RegisterRecord } from '@/api/registers';

const num = (n: number | null): string => (n === null ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: 3 }));
const asNum = (v: unknown): number | null => (typeof v === 'number' ? v : typeof v === 'string' && /^-?[0-9]+([.][0-9]+)?$/.test(v.trim()) ? Number(v) : null);

/**
 * B2: the computed reconciliation of the record's site, inside the Material Reconciliation form. Supplied, issued, returned, installed and remaining come from posted
 * movements and the As-Built record; nothing here is typed. The typed physical count and the variance reason stay on the record fields; when the record names an item of
 * the table, the row also shows the typed count and the computed variance (computed remaining minus the typed count, 4533). Mobile: the table scrolls sideways.
 */
export function MatReconPanel({ siteId, record }: { siteId: string | undefined; record?: RegisterRecord }) {
  const { t } = useTranslation();
  const q = useMatReconSite(siteId);
  const d = q.data;
  if (!d || !d.computed || d.items.length === 0) return null;
  const rec = record?.data as Record<string, unknown> | undefined;
  const recCode = String(rec?.item_desc ?? '').trim().toLowerCase();
  const typed = asNum(rec?.installed_qty);
  const variance = asNum(rec?.variance_computed);
  const cols = ['supplied', 'issued', 'returned', 'installed', 'remaining', 'contract'] as const;
  const matched = (code: string) => recCode !== '' && code.toLowerCase() === recCode;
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
      {d.items.some((r) => matched(r.code)) && typed !== null && (
        <p className="text-sm" data-testid="mat-recon-variance">
          {t('matRecon.typed_count')}: <bdi>{num(typed)}</bdi>{' · '}{t('matRecon.variance')}:{' '}
          <bdi className={variance !== null && variance !== 0 ? 'font-semibold text-lateInk' : 'font-semibold'} data-testid="mat-recon-variance-value">{num(variance)}</bdi>
          {variance !== null && variance !== 0 && <span className="text-mute">{' — '}{t('matRecon.variance_reason_hint')}</span>}
        </p>
      )}
    </section>
  );
}
