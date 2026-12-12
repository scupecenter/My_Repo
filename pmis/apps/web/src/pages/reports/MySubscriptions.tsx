import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMySubscriptions, useSetSubscriptionPaused, useUnsubscribeMine } from '@/api/reportSubscriptions';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, QueryFallback } from '@/components/States';

/**
 * C1-12 (migration 10303): "My subscriptions". Every scheduled report the user subscribed
 * to, with pause/resume and unsubscribe. A subscription whose schedule no longer exists keeps
 * its row with no name; the next mail for it is never sent. Search finds this page under
 * "my subscriptions".
 */
export function MySubscriptionsPage() {
  const { t } = useTranslation();
  const [err, setErr] = useState<string | null>(null);
  const subs = useMySubscriptions();
  const setPaused = useSetSubscriptionPaused();
  const unsubscribe = useUnsubscribeMine();

  return (
    <div data-testid="page-my-subscriptions">
      <PageHeader title={t('reports.subscriptions.title')} subtitle={t('reports.subscriptions.note')} />
      {!subs.data ? <QueryFallback queries={[subs]} testid="my-subscriptions-loading" /> : subs.data.items.length === 0 ? (
        <EmptyState title={t('reports.subscriptions.empty')} />
      ) : (
        <ul>
          {subs.data.items.map((s) => (
            <li key={s.id}>
              <span>{s.schedule_name ?? t('reports.subscriptions.no_schedule')}</span>
              <span>{s.channel === 'mail' ? t('reports.subscriptions.channel_mail') : t('reports.subscriptions.channel_app')}</span>
              {s.paused && <span>{t('reports.subscriptions.paused')}</span>}
              <button
                data-testid={`subscription-${s.paused ? 'resume' : 'pause'}-${s.id}`}
                onClick={() => setPaused.mutate({ id: s.id, paused: !s.paused }, { onError: (e) => setErr(errText(e, t)) })}
                disabled={setPaused.isPending}
              >
                {s.paused ? t('reports.subscriptions.resume') : t('reports.subscriptions.pause')}
              </button>
              <button
                data-testid={`subscription-unsubscribe-${s.id}`}
                onClick={() => unsubscribe.mutate(s.id, { onError: (e) => setErr(errText(e, t)) })}
                disabled={unsubscribe.isPending}
              >
                {t('reports.subscriptions.unsubscribe')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {err && <p role="alert">{err}</p>}
    </div>
  );
}
