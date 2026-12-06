import { useTranslation } from 'react-i18next';
import { useReportDeliveries } from '@/api/reports';

/** The delivery log of the Report Center (step 4a): what was sent, as of when, to whom and how each mail went. "Saved figures" opens the snapshot of that run. */
export function ReportDeliveryLog({ onOpenSnapshot }: { onOpenSnapshot: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const log = useReportDeliveries();
  const items = log.data?.items ?? [];
  const fmt = (v: string) => new Date(v).toLocaleString(i18n.language === 'ar' ? 'ar' : 'en-GB');
  return (
    <section className="card space-y-2 p-4 print:hidden" data-testid="rc-log">
      <h2 className="font-bold">{t('reportCenter.log_title')}</h2>
      {log.data && !items.length && <p className="text-sm text-mute" data-testid="rc-log-empty">{t('reportCenter.log_empty')}</p>}
      {!!items.length && (
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="text-mute"><tr><th className="p-2 text-start">{t('reportCenter.report')}</th><th className="p-2 text-start">{t('reportCenter.sent_at')}</th><th className="p-2 text-start">{t('reportCenter.as_of_col')}</th><th className="p-2 text-start">{t('reportCenter.recipients')}</th><th className="p-2" /></tr></thead>
          <tbody>{items.map((d) => (
            <tr key={d.id} className="border-t border-line align-top" data-testid={`rc-log-${d.id}`}>
              <td className="p-2">{d.report_key}</td><td className="p-2">{fmt(d.created_at)}<div className="text-xs text-mute">{d.created_by_name}</div></td><td className="p-2">{fmt(d.as_of)}</td>
              <td className="p-2">{d.recipients.map((r) => <div key={r.user_id}>{r.name}: {t(`reportCenter.status.${r.status}`)}{r.error ? ` (${r.error})` : ''}</div>)}{d.contacts?.map((c) => <div key={c.contact_id} data-testid={`rc-log-contact-${c.contact_id}`}>{c.company} / {c.name}: {t(`reportCenter.status.${c.status}`)}{c.error ? ` (${c.error})` : ''}</div>)}</td>
              <td className="p-2"><button type="button" className="btn" data-testid={`rc-log-open-${d.id}`} onClick={() => onOpenSnapshot(d.id)}>{t('reportCenter.saved_figures')}</button></td>
            </tr>))}
          </tbody>
        </table></div>
      )}
    </section>
  );
}
