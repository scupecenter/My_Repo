import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIntegrationLinks, useReconciliation, useReconcileNow } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtTs, LinkFilter, ReasonDialog } from './shared';
import { Table } from '@/components/Table';

/** Paged reconciliation mismatches and the run-now override. */
export function IntegrationReconciliation() {
  const { t } = useTranslation();
  const toast = useToast();
  const [link, setLink] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const recon = useReconciliation({ link, cursor: cursors[cursors.length - 1] });
  const links = useIntegrationLinks();
  const runNow = useReconcileNow();
  const [pending, setPending] = useState<string | null>(null);

  return (
    <section data-testid="integration-reconciliation">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <LinkFilter value={link} onChange={(id) => { setLink(id); setCursors([]); }} />
        {link && <button type="button" className="btn" data-testid="recon-run-now" onClick={() => setPending(link)}>{t('integration.run_now')}</button>}
      </div>
      {recon.isLoading ? <LoadingSkeleton /> : recon.isError ? <ErrorState onRetry={() => void recon.refetch()} /> : !recon.data?.items.length ? (
        <EmptyState title={t('integration.recon_empty')} hint={t('integration.recon_empty_body')} />
      ) : (
        <div className="overflow-x-auto" data-testid="recon-scroll"><Table caption={t('integration.nav_reconciliation')} className="min-w-[48rem] w-full border-separate border-spacing-x-3 border-spacing-y-2 text-start text-sm [&_td]:align-top [&_th]:text-start" data-testid="integration-recon-table">
          <thead><tr>
            <th>{t('integration.col_at')}</th><th>{t('integration.col_link')}</th><th>{t('integration.col_register')}</th><th>{t('integration.col_record')}</th>
            <th>{t('integration.col_field')}</th><th>{t('integration.col_incoming')}</th><th>{t('integration.col_current')}</th><th>{t('integration.col_status')}</th>
          </tr></thead>
          <tbody>
            {recon.data.items.map((r) => (
              <tr key={r.id} data-testid={`recon-${r.id}`}>
                <td>{fmtTs(r.created_at)}</td><td>{r.link_label}</td><td>{t(`register.${r.register_key}`, r.register_key)}</td>
                <td className="font-mono text-xs" title={r.record_id ?? undefined}>{r.record_id?.slice(0, 8) ?? '-'}</td><td>{r.field}</td><td>{r.incoming ?? '-'}</td><td>{r.current ?? '-'}</td>
                <td>{r.resolution ? t(`integration.res_${r.resolution}`, r.resolution) : t(`integration.state_${r.state}`, r.state)}</td>
              </tr>
            ))}
          </tbody>
        </Table></div>
      )}
      {(cursors.length > 0 || recon.data?.page.next_cursor) && <div className="flex gap-2 pt-2">
        <button type="button" className="btn" disabled={!cursors.length || recon.isFetching} onClick={() => setCursors(cursors.slice(0, -1))}>{t('integration.recon_previous')}</button>
        <button type="button" className="btn" disabled={!recon.data?.page.next_cursor || recon.isFetching} onClick={() => { const next = recon.data?.page.next_cursor; if (next) setCursors([...cursors, next]); }}>{t('integration.recon_next')}</button>
      </div>}
      <ReasonDialog open={!!pending} title={t('integration.run_now') + (pending ? ` · ${links.data?.items.find((l) => l.id === pending)?.label ?? ''}` : '')} busy={runNow.isPending}
        onConfirm={(reason) => { if (!pending) return; runNow.mutate({ id: pending, reason }, { onSuccess: () => toast(t('integration.done')), onError: (e) => toast(e.message) }); setPending(null); }}
        onClose={() => setPending(null)} />
    </section>
  );
}
