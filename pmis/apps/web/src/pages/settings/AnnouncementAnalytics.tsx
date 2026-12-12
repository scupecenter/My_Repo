import { Megaphone } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAnnouncements } from '@/api/msg';
import { QueryFallback } from '@/components/States';

const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);

/**
 * Settings > Connect > Announcements (GAP-5 of the MSG-1 umbrella, migration 3903, contract 0.15.3903): read and answer
 * rates per announcement from the existing results data, read only. A recipient counts as read once they were active
 * after the send - the pop-up cannot be dismissed without answering (ADR 0013). The numbers follow the results right:
 * the sender and System Admins see them, anyone else reads zeros.
 */
export function AnnouncementAnalytics() {
  const { t } = useTranslation();
  const q = useAnnouncements();
  if (!q.data) return <QueryFallback queries={[q]} testid="annset-loading" />;
  const rows = q.data;
  return (
    <section className="card space-y-3 p-4" data-testid="page-announcement-analytics">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Megaphone size={16} aria-hidden />{t('ann.card_title')}</h2>
        <p className="text-sm text-mute">{t('ann.card_note')}</p>
      </div>
      {rows.length === 0 && <p className="text-sm text-mute" data-testid="annset-empty">{t('ann.card_empty')}</p>}
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-card2 text-mute"><tr>
              <th className="p-2 text-start">{t('ann.col_title')}</th><th className="p-2 text-start">{t('ann.col_sent')}</th><th className="p-2 text-start">{t('ann.recipients')}</th><th className="p-2 text-start">{t('ann.col_rates')}</th>
            </tr></thead>
            <tbody data-testid="annset-rows">
              {rows.map((a) => (
                <tr key={a.id} className="border-b border-line" data-testid={`annset-row-${a.id}`}>
                  <td className="p-2"><Link className="underline" to={`/admin/announcements/${a.id}`} dir="auto">{a.title}</Link></td>
                  <td className="p-2 text-mute">{a.created_at.slice(0, 10)}</td>
                  <td className="p-2">{a.recipient_count}</td>
                  <td className="p-2" data-testid={`annset-rates-${a.id}`}>{t('ann.rates', { read: pct(a.read_count, a.recipient_count), answer: pct(a.agree_count + a.disagree_count, a.recipient_count) })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
