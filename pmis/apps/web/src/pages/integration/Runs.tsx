import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIntegrationRuns, useRollbackRun } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtTs, LinkFilter, ReasonDialog } from './shared';
import { Table } from '@/components/Table';

/** Runs (27, 35): one row per sync run, with run-now on the Links screen and rollback here for a reversible run. */
export function IntegrationRuns() {
  const { t } = useTranslation();
  const toast = useToast();
  const [link, setLink] = useState('');
  const [status, setStatus] = useState('');
  const [day, setDay] = useState('');
  const runs = useIntegrationRuns({ link, status, day });
  const rollback = useRollbackRun();
  const [pending, setPending] = useState<string | null>(null);

  return (
    <section data-testid="integration-runs">
      <div className="mb-2 flex flex-wrap gap-2">
        <LinkFilter value={link} onChange={setLink} />
        <select className="input" data-testid="integration-filter-status" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('integration.filter_status')}>
          <option value="">{t('integration.all_statuses')}</option>
          {['queued', 'running', 'done', 'failed', 'rolled_back'].map((s) => <option key={s} value={s}>{t(`integration.run_${s}`)}</option>)}
        </select>
        <input type="date" className="input" data-testid="integration-filter-day" value={day} onChange={(e) => setDay(e.target.value)} aria-label={t('integration.filter_day')} />
      </div>
      {runs.isLoading ? <LoadingSkeleton /> : runs.isError ? <ErrorState onRetry={() => void runs.refetch()} /> : !runs.data?.items.length ? (
        <EmptyState title={t('integration.runs_empty')} hint={t('integration.runs_empty_body')} />
      ) : (
        <Table caption={t('integration.nav_runs')} className="table" data-testid="integration-runs-table">
          <thead><tr>
            <th>{t('integration.col_started')}</th><th>{t('integration.col_link')}</th><th>{t('integration.col_kind')}</th><th>{t('integration.col_finished')}</th>
            <th>{t('integration.col_status')}</th><th>{t('integration.col_counts')}</th><th></th>
          </tr></thead>
          <tbody>
            {runs.data.items.map((r) => (
              <tr key={r.id} data-testid={`integration-run-${r.id}`}>
                <td className="text-xs">{fmtTs(r.started_at)}</td>
                <td>{r.link_label}</td>
                <td>{t(`integration.kind_${r.kind}`)}</td>
                <td className="text-xs">{r.reversed_at ? t('integration.run_rolled_back') : fmtTs(r.finished_at)}</td>
                <td>{t(`integration.run_${r.status}`, r.status)}</td><td className="text-xs">{t('integration.counts', r.counts)}</td>
                <td>{r.reversible && !r.reversed_at && (
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid={`rollback-${r.id}`} onClick={() => setPending(r.id)}>{t('integration.rollback')}</button>
                )}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <ReasonDialog open={!!pending} title={t('integration.rollback')} busy={rollback.isPending}
        onConfirm={(reason) => { if (!pending) return; rollback.mutate({ id: pending, reason }, { onSuccess: () => toast(t('integration.done')), onError: (e) => toast(e.message) }); setPending(null); }}
        onClose={() => setPending(null)}>
        <p className="text-sm text-mute">{t('integration.rollback_warn')}</p>
      </ReasonDialog>
    </section>
  );
}
