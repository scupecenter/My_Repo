import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeadLetter, useDiscardDead, useRequeueDead, useRequeueOutboxDead } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtTs, LinkFilter, ReasonDialog } from './shared';
import { Table } from '@/components/Table';

/** Dead letter (10): the parked failures of every link, re-queued or discarded per row (the automatic policy lives on the link). */
export function IntegrationDeadLetter() {
  const { t } = useTranslation();
  const toast = useToast();
  const [link, setLink] = useState('');
  const dead = useDeadLetter({ link });
  const requeue = useRequeueDead();
  const requeueOutbox = useRequeueOutboxDead();
  const discard = useDiscardDead();
  const [pending, setPending] = useState<{ kind: 'requeue' | 'discard'; id: string; source: 'delivery' | 'outbox' } | null>(null);

  const confirm = (reason: string) => {
    if (!pending) return;
    const m = pending.kind === 'discard' ? discard : pending.source === 'outbox' ? requeueOutbox : requeue;
    m.mutate({ id: pending.id, reason }, { onSuccess: () => toast(t('integration.done')), onError: (e) => toast(e.message) });
    setPending(null);
  };

  return (
    <section data-testid="integration-dead-letter">
      <div className="mb-2 flex flex-wrap gap-2"><LinkFilter value={link} onChange={setLink} /></div>
      {dead.isLoading ? <LoadingSkeleton /> : dead.isError ? <ErrorState onRetry={() => void dead.refetch()} /> : !dead.data?.items.length ? (
        <EmptyState title={t('integration.dead_empty')} hint={t('integration.dead_empty_body')} />
      ) : (
        <Table caption={t('integration.nav_dead_letter')} className="table" data-testid="integration-dead-table">
          <thead><tr>
            <th>{t('integration.col_at')}</th><th>{t('integration.col_link')}</th><th>{t('integration.col_direction')}</th>
            <th>{t('integration.col_payload')}</th><th>{t('integration.col_error')}</th><th>{t('integration.col_attempts')}</th><th>{t('integration.col_requeues')}</th><th></th>
          </tr></thead>
          <tbody>
            {dead.data.items.map((r) => (
              <tr key={`${r.source}-${r.id}`} data-testid={`dead-${r.source}-${r.id}`}>
                <td className="text-xs">{fmtTs(r.at)}</td>
                <td>{r.link_label ?? '-'}</td>
                <td>{t(`integration.dir_${r.direction}`)}</td>
                <td className="max-w-56 truncate text-xs">{r.payload_summary}</td>
                <td className="max-w-56 truncate text-xs">{r.error}</td>
                <td>{r.attempts}</td>
                <td>{r.requeues}</td>
                <td className="flex gap-1">
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid={`requeue-${r.source}-${r.id}`} onClick={() => setPending({ kind: 'requeue', id: r.id, source: r.source })}>{t('integration.requeue')}</button>
                  {r.source === 'delivery' ? <button type="button" className="btn px-2 py-1 text-xs" data-testid={`discard-${r.id}`} onClick={() => setPending({ kind: 'discard', id: r.id, source: r.source })}>{t('integration.discard')}</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <ReasonDialog open={!!pending} title={pending ? t(pending.kind === 'requeue' ? 'integration.requeue' : 'integration.discard') : ''} busy={requeue.isPending || requeueOutbox.isPending || discard.isPending} onConfirm={confirm} onClose={() => setPending(null)} />
    </section>
  );
}
