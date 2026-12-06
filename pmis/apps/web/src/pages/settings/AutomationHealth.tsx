import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuditFallback, useAutomationHealth, useDeliveryRetry, useReplayAuditFallback, useSetAutomationChannels } from '@/api/automationHealth';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * Report2 opportunity 1 + A6/A8/A10 (migration 9110): automation health dashboard on the System health page.
 * Channels are OFF by default; changing them, retrying a delivery and replaying an audit fallback row each take a reason and are audited.
 */
export function AutomationHealth() {
  const { t } = useTranslation();
  const toast = useToast();
  const health = useAutomationHealth();
  const fallback = useAuditFallback();
  const setChannels = useSetAutomationChannels();
  const retry = useDeliveryRetry();
  const replay = useReplayAuditFallback();
  const [pending, setPending] = useState<null | { kind: 'channels'; email: boolean; push: boolean } | { kind: 'retry' } | { kind: 'replay'; id: number }>(null);
  const [retryKind, setRetryKind] = useState('outbound');
  const [retryId, setRetryId] = useState('');
  if (!health.data) return null;
  const h = health.data;
  const submit = (reason: string) => {
    if (!pending) return;
    const done = { onSuccess: () => { toast(t('automationHealth.done')); setPending(null); } };
    if (pending.kind === 'channels') setChannels.mutate({ email: pending.email, push: pending.push, reason }, done);
    else if (pending.kind === 'retry') retry.mutate({ kind: retryKind, id: retryId.trim(), reason }, done);
    else replay.mutate({ id: pending.id, reason }, done);
  };
  const busy = setChannels.isPending || retry.isPending || replay.isPending;
  const err = setChannels.error ?? retry.error ?? replay.error;
  return (
    <div className="space-y-3 rounded-md bg-card2 p-3 text-sm" data-testid="automation-health">
      <p className="font-semibold">{t('automationHealth.title')}</p>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2">
          <input type="checkbox" data-testid="ah-channel-email" checked={h.channels.email}
            onChange={(e) => setPending({ kind: 'channels', email: e.target.checked, push: h.channels.push })} />
          {t('automationHealth.email_channel')}
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" data-testid="ah-channel-push" checked={h.channels.push}
            onChange={(e) => setPending({ kind: 'channels', email: h.channels.email, push: e.target.checked })} />
          {t('automationHealth.push_channel')}
        </label>
        <span data-testid="ah-outbound">{t('automationHealth.outbound', { state: h.outbound_enabled ? t('automationHealth.on') : t('automationHealth.off') })}</span>
        <span data-testid="ah-push-counts">{t('automationHealth.push_counts', { subs: h.push_subscriptions, claimed: h.push_claimed, failing: h.push_failing })}</span>
        <span data-testid="ah-audit-pending">{t('automationHealth.audit_pending', { count: h.audit_fallback_pending })}</span>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs">{t('automationHealth.retry_kind')}
          <select className="input mt-1" data-testid="ah-retry-kind" value={retryKind} onChange={(e) => setRetryKind(e.target.value)}>
            <option value="outbound">outbound</option><option value="mail">mail</option><option value="push">push</option>
          </select></label>
        <label className="text-xs">{t('automationHealth.retry_id')}
          <input className="input mt-1 w-72" data-testid="ah-retry-id" dir="ltr" value={retryId} onChange={(e) => setRetryId(e.target.value)} /></label>
        <button type="button" className="btn" data-testid="ah-retry" disabled={!retryId.trim()} onClick={() => setPending({ kind: 'retry' })}>{t('automationHealth.retry')}</button>
      </div>
      {(fallback.data?.items ?? []).length > 0 && (
        <ul className="space-y-1" data-testid="ah-fallback-list">
          {fallback.data!.items.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono">{x.action} · {x.entity_type} · {x.entity_id ?? ''}</span>
              <button type="button" className="btn px-2 py-1 text-xs" data-testid={`ah-replay-${x.id}`} onClick={() => setPending({ kind: 'replay', id: x.id })}>{t('automationHealth.replay')}</button>
            </li>
          ))}
        </ul>
      )}
      {pending && (
        <FormDialog open onClose={() => setPending(null)} testid="ah-dialog" title={t('automationHealth.title')} busy={busy}
          error={err ? errText(err, t) : null} onSubmit={submit} />
      )}
    </div>
  );
}
