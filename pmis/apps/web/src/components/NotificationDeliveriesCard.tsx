import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotificationDeliveries } from '@/api/notificationDeliveries';
import { QueryFallback } from '@/components/States';

const CHANNELS = ['in_app', 'push', 'mail', 'webhook'] as const;
const STATUSES = ['queued', 'sent', 'failed', 'skipped'] as const;

/** Settings > Notifications: did each notification reach the person, per channel (U-04, contract 0.15.4430). Read only; nothing here sends or changes anything. */
export function NotificationDeliveriesCard() {
  const { t, i18n } = useTranslation();
  const [channel, setChannel] = useState('');
  const [status, setStatus] = useState('');
  const q = useNotificationDeliveries(channel, status);
  if (!q.data) return <QueryFallback queries={[q]} testid="ndl-loading" />;
  const n = (c: string, s: string) => q.data.counts.find((x) => x.channel === c && x.status === s)?.count ?? 0;
  return (
    <section className="card space-y-3 p-4" data-testid="ndl-card">
      <div><h2 className="font-bold" title={t('ndl.hint')}>{t('ndl.title')}</h2><p className="text-sm text-mute">{t('ndl.note')}</p></div>
      <table className="w-full text-sm" data-testid="ndl-counts">
        <thead><tr><th className="text-start">{t('ndl.channel')}</th>{STATUSES.map((s) => <th key={s} className="text-start" title={t(`ndl.hint_${s}`)}>{t(`ndl.s_${s}`)}</th>)}</tr></thead>
        <tbody>{CHANNELS.map((c) => <tr key={c} data-testid={`ndl-row-${c}`}><td>{t(`ndl.c_${c}`)}</td>{STATUSES.map((s) => <td key={s}>{n(c, s)}</td>)}</tr>)}</tbody>
      </table>
      <div className="flex flex-wrap gap-2">
        <select className="input" value={channel} onChange={(e) => setChannel(e.target.value)} aria-label={t('ndl.channel')} title={t('ndl.hint_filter')} data-testid="ndl-channel">
          <option value="">{t('ndl.all_channels')}</option>{CHANNELS.map((c) => <option key={c} value={c}>{t(`ndl.c_${c}`)}</option>)}
        </select>
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('ndl.status')} title={t('ndl.hint_filter')} data-testid="ndl-status">
          <option value="">{t('ndl.all_statuses')}</option>{STATUSES.map((s) => <option key={s} value={s}>{t(`ndl.s_${s}`)}</option>)}
        </select>
      </div>
      {q.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="ndl-empty">{t('ndl.empty')}</p> : (
        <ul className="divide-y text-sm" data-testid="ndl-items">
          {q.data.items.map((r) => (
            <li key={r.id} className="py-2" data-testid="ndl-item">
              <div className="font-medium">{r.title}</div>
              <div className="text-mute">{r.user?.display_name ?? '-'} · {t(`ndl.c_${r.channel}`)} · {t(`ndl.s_${r.status}`)} · {new Date(r.created_at).toLocaleString(i18n.language)}{r.attempts > 0 ? ` · ${t('ndl.attempts', { n: r.attempts })}` : ''}</div>
              {r.last_error ? <div className="text-warn">{r.last_error}</div> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
