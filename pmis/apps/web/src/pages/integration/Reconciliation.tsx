import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIntegrationLinks, useReconciliation, useReconcileNow } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtTs, LinkFilter, ReasonDialog } from './shared';

/** Reconciliation (34): counts and checksums per register per period, the mismatch list, run now and export. */
export function IntegrationReconciliation() {
  const { t } = useTranslation();
  const toast = useToast();
  const [link, setLink] = useState('');
  const recon = useReconciliation({ link });
  const links = useIntegrationLinks();
  const runNow = useReconcileNow();
  const [pending, setPending] = useState<string | null>(null);

  return (
    <section data-testid="integration-reconciliation">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <LinkFilter value={link} onChange={setLink} />
        {link && <button type="button" className="btn" data-testid="recon-run-now" onClick={() => setPending(link)}>{t('integration.run_now')}</button>}
        {link && <a className="btn" data-testid="recon-export" href={`/api/v1/integration/reconciliation/export?link=${encodeURIComponent(link)}`}>{t('integration.export')}</a>}
      </div>
      {recon.isLoading ? <LoadingSkeleton /> : recon.isError ? <ErrorState onRetry={() => void recon.refetch()} /> : !recon.data?.items.length ? (
        <EmptyState title={t('integration.recon_empty')} hint={t('integration.recon_empty_body')} />
      ) : (
        <table className="table" data-testid="integration-recon-table">
          <thead><tr>
            <th>{t('integration.col_link')}</th><th>{t('integration.col_register')}</th><th>{t('integration.col_period')}</th>
            <th>{t('integration.col_count_ours')}</th><th>{t('integration.col_count_theirs')}</th><th>{t('integration.col_checksum')}</th><th>{t('integration.col_mismatches')}</th><th>{t('integration.col_ran')}</th>
          </tr></thead>
          <tbody>
            {recon.data.items.map((r) => (
              <tr key={r.id} data-testid={`recon-${r.id}`}>
                <td>{r.link_label}</td>
                <td>{t(`register.${r.register_key}`, r.register_key)}</td>
                <td>{r.period}</td>
                <td>{r.count_ours}</td>
                <td>{r.count_theirs}</td>
                <td>{r.checksum_match ? t('common.yes') : t('common.no')}</td>
                <td>{r.mismatches > 0 ? <span className="rounded bg-waitBg px-1.5 text-xs text-waitInk" data-testid={`recon-mismatch-${r.id}`}>{r.mismatches}</span> : 0}</td>
                <td className="text-xs">{fmtTs(r.ran_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ReasonDialog open={!!pending} title={t('integration.run_now') + (pending ? ` · ${links.data?.items.find((l) => l.id === pending)?.label ?? ''}` : '')} busy={runNow.isPending}
        onConfirm={(reason) => { if (!pending) return; runNow.mutate({ id: pending, reason }, { onSuccess: () => toast(t('integration.done')), onError: (e) => toast(e.message) }); setPending(null); }}
        onClose={() => setPending(null)} />
    </section>
  );
}
