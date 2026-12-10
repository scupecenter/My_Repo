import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RESOLUTIONS, useConflicts, useResolveConflict, type Resolution } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtTs, LinkFilter, ReasonDialog } from './shared';

/** Conflicts (18): what the policy parked for a person; the pick button resolves field by field. */
export function IntegrationConflicts() {
  const { t } = useTranslation();
  const toast = useToast();
  const [link, setLink] = useState('');
  const [state, setState] = useState('open');
  const conflicts = useConflicts({ link, state });
  const resolve = useResolveConflict();
  const [pending, setPending] = useState<{ id: string; resolution: Resolution } | null>(null);
  const [manual, setManual] = useState('');

  return (
    <section data-testid="integration-conflicts">
      <div className="mb-2 flex flex-wrap gap-2">
        <LinkFilter value={link} onChange={setLink} />
        <select className="input" data-testid="integration-filter-state" value={state} onChange={(e) => setState(e.target.value)} aria-label={t('integration.filter_state')}>
          <option value="open">{t('integration.state_open')}</option>
          <option value="resolved">{t('integration.state_resolved')}</option>
          <option value="">{t('integration.all_statuses')}</option>
        </select>
      </div>
      {conflicts.isLoading ? <LoadingSkeleton /> : conflicts.isError ? <ErrorState onRetry={() => void conflicts.refetch()} /> : !conflicts.data?.items.length ? (
        <EmptyState title={t('integration.conflicts_empty')} hint={t('integration.conflicts_empty_body')} />
      ) : (
        <table className="table" data-testid="integration-conflicts-table">
          <thead><tr>
            <th>{t('integration.col_at')}</th><th>{t('integration.col_link')}</th><th>{t('integration.col_record')}</th>
            <th>{t('integration.col_field')}</th><th>{t('integration.col_incoming')}</th><th>{t('integration.col_current')}</th><th></th>
          </tr></thead>
          <tbody>
            {conflicts.data.items.map((c) => (
              <tr key={c.id} data-testid={`conflict-${c.id}`}>
                <td className="text-xs">{fmtTs(c.at)}</td>
                <td>{c.link_label}</td>
                <td>{c.record_label}<span className="block text-xs text-mute">{t(`register.${c.register_key}`, c.register_key)}</span></td>
                <td className="font-mono text-xs">{c.field}</td>
                <td className="max-w-48 truncate text-xs">{c.incoming ?? '-'}</td>
                <td className="max-w-48 truncate text-xs">{c.current ?? '-'}</td>
                <td className="flex flex-wrap gap-1">{c.state === 'open' ? RESOLUTIONS.map((r) => (
                  <button key={r} type="button" className="btn px-2 py-1 text-xs" data-testid={`pick-${r}-${c.id}`} title={t(`integration.res_${r}_hint`)} onClick={() => { setManual(''); setPending({ id: c.id, resolution: r }); }}>{t(`integration.res_${r}`)}</button>
                )) : <span className="text-xs text-mute" data-testid={`resolved-${c.id}`}>{c.resolution ? t(`integration.res_${c.resolution}`, c.resolution) : t('integration.state_resolved')}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ReasonDialog open={!!pending} title={pending ? t(`integration.res_${pending.resolution}`) : ''} busy={resolve.isPending}
        onConfirm={(reason) => { if (!pending) return; resolve.mutate({ id: pending.id, resolution: pending.resolution, manual_value: manual, reason }, { onSuccess: () => toast(t('integration.done')), onError: (e) => toast(e.message) }); setPending(null); }}
        onClose={() => setPending(null)}>
        {pending && <p className="text-sm text-mute">{t(`integration.res_${pending.resolution}_hint`)}</p>}
        {pending?.resolution === 'manual' && (
          <label className="block text-sm"><span className="text-mute">{t('integration.res_manual_value')}</span>
            <input className="input mt-1 w-full" data-testid="resolve-manual-value" value={manual} onChange={(e) => setManual(e.target.value)} /></label>
        )}
      </ReasonDialog>
    </section>
  );
}
