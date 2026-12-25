import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIntegrationHealth, useSilenceLink } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtTs, ReasonDialog } from './shared';

// Do not offer alert muting until both the health read and alert worker honor the saved timestamp.
const ALERT_SILENCE_ENFORCED: boolean = false;

/** Health (38): per-link status at a glance - last success, lag, dead-letter count, failure rate. Read-only under the view right; silence is the only write. */
export function IntegrationHealth() {
  const { t } = useTranslation();
  const toast = useToast();
  const health = useIntegrationHealth();
  const silence = useSilenceLink();
  const [pending, setPending] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const items = health.data?.items ?? [];

  return (
    <section data-testid="integration-health">
      {health.isLoading ? <LoadingSkeleton /> : health.isError ? <ErrorState onRetry={() => void health.refetch()} /> : !items.length ? (
        <EmptyState title={t('integration.health_empty')} hint={t('integration.health_empty_body')} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="integration-health-grid">
          {items.map((h) => (
            <div key={h.link_id} className="card space-y-1 p-4" data-testid={`health-${h.code}`}>
              <div className="flex items-center justify-between">
                <h2 className="font-bold">{h.label}</h2>
                <span className={`rounded px-1.5 text-xs ${h.status === 'ok' ? 'bg-okBg text-okInk' : h.status === 'off' ? 'bg-waitBg text-waitInk' : 'bg-badBg text-badInk'}`} data-testid={`health-status-${h.code}`}>{t(`integration.health_${h.status}`)}</span>
              </div>
              <p className="text-xs text-mute">{h.mode === 'test' ? t('integration.mode_test') : t('integration.mode_live')} · {h.enabled ? t('common.yes') : t('common.no')}</p>
              <dl className="grid grid-cols-2 gap-x-3 text-sm">
                <dt className="text-mute">{t('integration.col_last_success')}</dt><dd>{fmtTs(h.last_success_at)}</dd>
                <dt className="text-mute">{t('integration.health_lag')}</dt><dd>{h.lag_seconds == null ? '-' : t('integration.lag_seconds', { s: h.lag_seconds })}</dd>
                <dt className="text-mute">{t('integration.health_dead')}</dt><dd>{h.dead_count}</dd>
                <dt className="text-mute">{t('integration.health_failrate')}</dt><dd>{h.failure_rate_pct}%</dd>
              </dl>
              {ALERT_SILENCE_ENFORCED && (h.silenced_until && Date.parse(h.silenced_until) > now ? <p className="text-xs text-mute" data-testid={`health-silenced-${h.code}`}>{t('integration.silenced_until', { at: fmtTs(h.silenced_until) })}</p> : (
                <button type="button" className="btn px-2 py-1 text-xs" data-testid={`silence-${h.code}`} onClick={() => setPending(h.link_id)}>{t('integration.silence')}</button>
              ))}
            </div>
          ))}
        </div>
      )}
      <ReasonDialog open={ALERT_SILENCE_ENFORCED && !!pending} title={t('integration.silence')} busy={silence.isPending}
        onConfirm={(reason) => { if (!pending) return; const until = new Date(Date.now() + 24 * 3600 * 1000).toISOString(); silence.mutate({ id: pending, until, reason }, { onSuccess: () => toast(t('integration.done')), onError: (e) => toast(e.message) }); setPending(null); }}
        onClose={() => setPending(null)}>
        <p className="text-sm text-mute">{t('integration.silence_hint')}</p>
      </ReasonDialog>
    </section>
  );
}

