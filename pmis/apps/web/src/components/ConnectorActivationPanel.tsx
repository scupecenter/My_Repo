import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface OverviewItem {
  key: string; test_status: string; tested_at: string;
  last_success_at: string | null; weekly_test_due: boolean;
  secret_expires_at: string | null; expiry_warning: string;
  queue: { pending: number; dead: number };
}

/** CON-16 one screen: state, last success, queue, dead letters, expiry, Replay. */
export function ConnectorActivationPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['connectorActivationOverview'], retry: false,
    queryFn: () => api.get<{ items: OverviewItem[] }>(
      '/settings/integrations/connections/activation-overview'),
  });
  const replay = useMutation({
    mutationFn: (key: string) => api.post(
      `/settings/integrations/connections/${key}/dead-letter-replay`,
      { body: { reason: 'Replay dead letters from Settings' } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['connectorActivationOverview'] }),
  });
  if (!q.data) return null;
  return (
    <section className="card space-y-2 p-4" data-testid="con16-activation-overview">
      <h3 className="font-semibold">{t('con16.title')}</h3>
      <p className="text-sm text-mute">{t('con16.rule')}</p>
      <ul className="space-y-1">
        {q.data.items.map((i) => (
          <li key={i.key} className="flex flex-wrap items-center gap-2 text-sm"
            data-testid={`con16-${i.key}`}>
            <span className="font-semibold">{i.key}</span>
            <span>{t('con16.last_success')}: {i.last_success_at ?? '—'}</span>
            <span>{t('con16.queue')}: {i.queue.pending} · {t('con16.dead')}: {i.queue.dead}</span>
            <span>{t('con16.expiry')}: {i.secret_expires_at ?? t('con16.expiry_missing')}
              {i.expiry_warning !== 'ok' ? ` (${t(`con16.warn_${i.expiry_warning}`)})` : ''}</span>
            {i.weekly_test_due && <span>{t('con16.weekly_due')}</span>}
            {i.queue.dead > 0 && (
              <button type="button" className="btn" data-testid={`con16-replay-${i.key}`}
                onClick={() => replay.mutate(i.key)}>{t('con16.replay')}</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
