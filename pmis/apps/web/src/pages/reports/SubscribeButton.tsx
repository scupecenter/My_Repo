import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSubscribe } from '@/api/reportSubscriptions';
import { errText } from '@/components/FormDialog';

/**
 * C1-12 (migration 10303): the Subscribe button on the report page. One click subscribes the
 * signed-in user to the report's schedule (mail by default); no schedule has to be created by
 * hand. Mount it on the report page next to the schedule control with the schedule that serves
 * the report; when the report has no schedule yet, hide the button and show the schedules link
 * instead — a mail that does not exist cannot be subscribed to.
 */
export function SubscribeButton({ scheduleId, scheduleName }: { scheduleId: string; scheduleName: string }) {
  const { t } = useTranslation();
  const subscribe = useSubscribe();
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (done) return <span data-testid="subscribe-done">{t('reports.subscriptions.subscribed', { name: scheduleName })}</span>;

  return (
    <span>
      <button
        data-testid="subscribe-button"
        onClick={() => subscribe.mutate({ schedule_id: scheduleId }, { onSuccess: () => setDone(true), onError: (e) => setErr(errText(e, t)) })}
        disabled={subscribe.isPending}
      >
        {t('reports.subscriptions.subscribe')}
      </button>
      {err && <span role="alert">{err}</span>}
    </span>
  );
}
