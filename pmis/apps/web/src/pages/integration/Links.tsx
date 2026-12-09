import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useIntegrationLinks, useRunNow, usePauseLink } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtTs, ReasonDialog } from './shared';
import { useState } from 'react';

/**
 * Links: the list of ERP links with their status. A link is the unit of activation (spec: created off, in test mode);
 * the Link editor opens from here and edits through the Settings tab's doors.
 */
export function IntegrationLinks() {
  const { t } = useTranslation();
  const toast = useToast();
  const links = useIntegrationLinks();
  const runNow = useRunNow();
  const pause = usePauseLink();
  const [pending, setPending] = useState<{ kind: 'run' | 'pause'; id: string; label: string } | null>(null);

  const confirm = (reason: string) => {
    if (!pending) return;
    const m = pending.kind === 'run' ? runNow : pause;
    m.mutate({ id: pending.id, reason }, { onSuccess: () => toast(t('integration.done')), onError: (e) => toast(e.message) });
    setPending(null);
  };

  return (
    <section data-testid="integration-links">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm text-mute">{t('integration.links_hint')}</p>
        <Link to="/admin/settings/integration/links?new=1" className="btn btn-accent" data-testid="integration-new-link">{t('integration.new_link')}</Link>
      </div>
      {links.isLoading ? <LoadingSkeleton /> : links.isError ? <ErrorState onRetry={() => void links.refetch()} /> : !links.data?.items.length ? (
        <EmptyState title={t('integration.links_empty')} hint={t('integration.links_empty_body')} />
      ) : (
        <table className="table" data-testid="integration-links-table">
          <thead><tr>
            <th>{t('integration.col_code')}</th><th>{t('integration.col_label')}</th><th>{t('integration.col_channel')}</th><th>{t('integration.col_registers')}</th>
            <th>{t('integration.col_mode')}</th><th>{t('integration.col_enabled')}</th><th>{t('integration.col_status')}</th><th>{t('integration.col_last_success')}</th><th></th>
          </tr></thead>
          <tbody>
            {links.data.items.map((l) => (
              <tr key={l.id} data-testid={`integration-link-${l.code}`}>
                <td className="font-mono text-xs">{l.code}</td>
                <td><Link className="text-link" to={`/admin/settings/integration/links?link=${l.id}`}>{l.label}</Link></td>
                <td>{t(`integration.channel_${l.channel}`)}</td>
                <td className="text-xs">{l.registers.map((r) => t(`register.${r}`, r)).join(', ')}</td>
                <td>{l.mode === 'test' ? <span className="rounded bg-waitBg px-1.5 text-xs text-waitInk" data-testid={`mode-test-${l.code}`}>{t('integration.mode_test')}</span> : t('integration.mode_live')}</td>
                <td>{l.enabled ? t('common.yes') : t('common.no')}</td>
                <td>{t(`integration.status_${l.status}`)}</td>
                <td className="text-xs">{fmtTs(l.last_success_at)}</td>
                <td className="flex gap-1">
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid={`run-now-${l.code}`} onClick={() => setPending({ kind: 'run', id: l.id, label: l.label })}>{t('integration.run_now')}</button>
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid={`pause-${l.code}`} onClick={() => setPending({ kind: 'pause', id: l.id, label: l.label })}>{t('integration.pause')}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ReasonDialog open={!!pending} title={pending ? t(pending.kind === 'run' ? 'integration.run_now' : 'integration.pause') + ` · ${pending.label}` : ''} busy={runNow.isPending || pause.isPending} onConfirm={confirm} onClose={() => setPending(null)} />
    </section>
  );
}
