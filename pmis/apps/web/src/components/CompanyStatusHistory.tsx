import { useTranslation } from 'react-i18next';
import { useCompanyStatus } from '@/api/registers';

const BAD = new Set(['suspended', 'blacklisted']);

/** K2b: the status of a company and the line of its status changes (date, from the record versions, status, reason, approver). Read only. */
export function CompanyStatusHistory({ partyId }: { partyId: string }) {
  const { t } = useTranslation();
  const q = useCompanyStatus(partyId);
  if (!q.data) return null;
  const s = (q.data.status ?? '').toLowerCase();
  const rows = q.data.history ?? [];
  return (
    <section className="card space-y-2 p-4" data-testid="company-status-history">
      <h2 className="font-bold">{t('companyStatusHistory.title')}</h2>
      <p className="text-sm" data-testid="company-status-now">
        <span className={`chip ${BAD.has(s) ? 'bg-waitBg text-waitInk' : 'bg-card2'}`}>{q.data.status ?? t('companyStatusHistory.none')}</span>
        {BAD.has(s) && q.data.reason ? <span className="ms-2">{t('companyStatusHistory.reason', { reason: q.data.reason })}</span> : null}
        {BAD.has(s) && q.data.date ? <span className="ms-2 text-mute">{t('companyStatusHistory.since', { date: q.data.date })}</span> : null}
      </p>
      {rows.length === 0 ? <p className="text-sm text-mute" data-testid="company-status-empty">{t('companyStatusHistory.empty')}</p> : (
        <table className="w-full text-sm" data-testid="company-status-rows">
          <thead><tr className="text-start text-mute">
            <th className="p-2 text-start">{t('companyStatusHistory.col_date')}</th><th className="p-2 text-start">{t('companyStatusHistory.col_status')}</th>
            <th className="p-2 text-start">{t('companyStatusHistory.col_reason')}</th><th className="p-2 text-start">{t('companyStatusHistory.col_approver')}</th>
          </tr></thead>
          <tbody>
            {rows.map((h) => (
              <tr key={h.version_no} className="border-t border-line" data-testid={`company-status-row-${h.version_no}`}>
                <td className="p-2">{h.date ?? h.approved_at ?? '—'}</td><td className="p-2">{h.status ?? '—'}</td>
                <td className="p-2">{h.reason ?? '—'}</td><td className="p-2">{h.approved_by ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="text-xs text-mute">{t('companyStatusHistory.note')}</p>
    </section>
  );
}
