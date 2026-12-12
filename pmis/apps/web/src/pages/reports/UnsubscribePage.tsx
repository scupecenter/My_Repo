import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useDoPublicUnsubscribe, usePublicUnsubscribe } from '@/api/reportSubscriptions';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { QueryFallback } from '@/components/States';

/**
 * C1-12 (migration 10303): the confirmation page the unsubscribe link in the mail footer
 * opens. No sign-in: the signed link is the credential. One click unsubscribes at once;
 * the same page offers pausing instead. The link is one-time and expires after
 * `reports.unsubscribe_token_days` (default 30 days).
 */
export function UnsubscribePage() {
  const { t } = useTranslation();
  const { token = '' } = useParams<{ token: string }>();
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const check = usePublicUnsubscribe(token);
  const doIt = useDoPublicUnsubscribe();

  const act = (action: 'unsubscribe' | 'pause') => {
    setErr(null);
    doIt.mutate({ token, action }, {
      onSuccess: () => setDone(action === 'pause' ? t('reports.subscriptions.paused_done') : t('reports.subscriptions.unsubscribed_done')),
      onError: (e) => setErr(errText(e, t)),
    });
  };

  if (done) return <div data-testid="unsubscribe-done"><PageHeader title={done} /></div>;

  return (
    <div data-testid="page-unsubscribe">
      <PageHeader title={t('reports.subscriptions.unsubscribe_title')} subtitle={t('reports.subscriptions.unsubscribe_note')} />
      {!check.data ? <QueryFallback queries={[check]} testid="unsubscribe-loading" /> : (
        <div>
          {check.data.paused && <p>{t('reports.subscriptions.already_paused')}</p>}
          <button data-testid="unsubscribe-confirm" onClick={() => act('unsubscribe')} disabled={doIt.isPending}>
            {t('reports.subscriptions.unsubscribe_now')}
          </button>
          <button data-testid="unsubscribe-pause" onClick={() => act('pause')} disabled={doIt.isPending}>
            {t('reports.subscriptions.pause_instead')}
          </button>
        </div>
      )}
      {err && <p role="alert">{err}</p>}
    </div>
  );
}
